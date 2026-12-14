"""
Supports autonumbering mechanism
"""


import logging
import re
from datetime import date
from typing import NamedTuple
from collections.abc import Callable
from collections.abc import Sequence
from xml.etree import ElementTree

from django.core.exceptions import ObjectDoesNotExist
from django.db import connection

logger = logging.getLogger(__name__)

from specifyweb.backend.context.app_resource import get_app_resource
from specifyweb.specify.datamodel import Table
from specifyweb.specify import models

from ..models import Splocalecontaineritem as Item
from ..api.filter_by_col import filter_by_collection

class AutonumberOverflowException(Exception):
    pass

ScopedFormatter = Callable[[Table, str], str]

class ScopeInfo(NamedTuple):
    db_id_field: str
    id: int
    scope: str
    django_id_field: str

def get_autonumber_group_filter(model, collection, format_name: str):
    default = lambda objs: filter_by_collection(objs, collection)

    scope_info = (
        ScopeInfo('collectionid', collection.id, 'coll', 'collectionmemberid') if hasattr(model, 'collectionmemberid') else
        ScopeInfo('disciplineid', collection.discipline.id, 'dsp', 'discipline_id') if hasattr(model, 'discipline_id') else
        ScopeInfo('divisionid', collection.discipline.division.id, 'div', 'division_id') if hasattr(model, 'division_id') else
        None
    )

    logger.info("autonumbering with %s and format_name = %r", scope_info, format_name)

    if scope_info is None or scope_info.db_id_field is None or scope_info.id is None:
        logger.debug("using default collection based autonumbering b/c of missing scope_info fields")
        return default

    sql = '''
    select distinct m.{db_id_field} from autonumsch_{scope} a
    inner join autonumberingscheme ans on ans.autonumberingschemeid = a.autonumberingschemeid
    inner join autonumsch_{scope} m on m.autonumberingschemeid = ans.autonumberingschemeid
    where a.{db_id_field} = %(gid)s and formatname = %(format_name)s
    '''.format(**scope_info._asdict())

    cursor = connection.cursor()
    try:
        cursor.execute(sql, {'gid': scope_info.id, 'format_name': format_name})
        rows = cursor.fetchall()
    finally:
        cursor.close()

    if len(rows) > 0:
        an_filter = {scope_info.django_id_field + '__in': [r[0] for r in rows]}
        logger.debug("using %s for autonumber filtering", an_filter)
        return lambda objs: objs.filter(**an_filter)
    else:
        logger.debug("using default collection based autonumbering b/c no autonumsch was found")
        return default

class FormatMismatch(ValueError):
    status_code = 400

    def __init__(self, *args: object, value: str, formatter: str) -> None:
        super().__init__(*args)
        self.value = value
        self.formatter = formatter

class UIFormatter(NamedTuple):
    model_name: str
    field_name: str
    fields: list["Field"]
    format_name: str
    alternatives: tuple[re.Pattern[str], ...] = ()
    input_template: str | None = None

    def parse_regexp(self) -> str:
        regexp = ''.join('(%s)' % f.wild_or_value_regexp() for f in self.fields)
        return '^%s$' % regexp

    def parse(self, value: str) -> Sequence[str]:
        match = re.fullmatch(self.parse_regexp(), value) if isinstance(value, str) else None
        if match is None:
            raise FormatMismatch(f"value {repr(value)} doesn't match formatter {self.value()}", value=repr(value), formatter=self.value())
        return match.groups()

    def parse_input(self, value: str) -> Sequence[str] | None:
        """Return primary format parts, or None for a literal matching an alternative value."""
        try:
            return self.parse(value)
        except FormatMismatch:
            if isinstance(value, str) and any(pattern.fullmatch(value) for pattern in self.alternatives):
                return None
            raise

    def value(self) -> str:
        return ''.join(f.value for f in self.fields)

    def autonumber_placeholder(self) -> str | None:
        value = self.input_template if self.input_template is not None else self.value()
        try:
            parsed = self.parse(value)
        except FormatMismatch:
            return None
        return value if self.needs_autonumber(parsed) else None

    def needs_autonumber(self, vals: Sequence[str]) -> bool:
        for f, v in zip(self.fields, vals):
            if f.is_wild(v):
                logger.debug("found wild field: %s with value: %s", f, v)
                return True
        logger.debug("no wild fields found")
        return False

    def autonumber_regexp(self, vals: Sequence[str]) -> str:
        return '^{}$'.format(''.join(
            f'({field.value_regexp() if field.is_wild(val) else re.escape(val)})'
            for field, val in zip(self.fields, vals)
        ))

    def fillin_year(self, vals: Sequence[str], year: int | None=None) -> list[str]:
        if year is None:
            year = date.today().year

        return [
            ("%d" % year) if field.by_year and field.is_wild(val) else val
            for field, val in zip(self.fields, vals)
        ]

    def autonumber_now(self, collection, model, vals: Sequence[str], year: int | None=None) -> str:
        with_year = self.fillin_year(vals, year)
        fieldname = self.field_name.lower()

        filtered_objs = self._autonumber_queryset(collection, model, fieldname, with_year)

        try:
            biggest = filtered_objs[0]
        except IndexError:
            filled_vals = self.fill_vals_no_prior(with_year)
        else:
            filled_vals = self.fill_vals_after(getattr(biggest, fieldname))

        return ''.join(filled_vals)

    def _autonumber_queryset(self, collection, model, fieldname: str, with_year: list[str]):
        group_filter = get_autonumber_group_filter(model, collection, self.format_name)
        # SQL's $ can match before a final newline. Only full primary matches
        # are candidates for the sequence.
        sequence_pattern = self.autonumber_regexp(with_year)[:-1] + r'\z'
        objs = model.objects.filter(**{fieldname + '__regex': sequence_pattern})
        return group_filter(objs).order_by('-' + fieldname)

    def apply_autonumbering(self, collection, obj, vals: Sequence[str]):
        field_name = self.field_name.lower()
        field_value = self.autonumber_now(collection, obj.__class__, vals)
        setattr(obj, field_name, field_value)

    def fill_vals_after(self, prior: str) -> list[str]:

        def inc_val(size: int, val: str) -> str:
            format_code = f"%0{size}d"
            new_val = format_code % (1 + int(val))
            if len(new_val) > size:
                raise AutonumberOverflowException(
                    'created value: %s longer than limit: %d current max: %s' %
                    (new_val, size, prior))
            return new_val

        return [
            inc_val(field.size, val) if field.inc else val
            for field, val in zip(self.fields, self.parse(prior))
        ]

    def fill_vals_no_prior(self, vals: Sequence[str]) -> list[str]:
        return [
            "1".zfill(field.size) if field.is_wild(val) else val
            for field, val in zip(self.fields, vals)
        ]

    def canonicalize(self, values: Sequence[str]) -> str:
        return ''.join([field.canonicalize(value) for field, value in zip(self.fields, values)])

    def apply_scope(self, collection, autonumbering_lock_dispatcher = None) -> ScopedFormatter:
        from specifyweb.specify.utils.autonumbering import highest_autonumbering_value
        def parser(table: Table, value: str) -> str:
            parsed = self.parse_input(value)
            if parsed is None:
                return value
            if self.needs_autonumber(parsed):
                canonicalized = highest_autonumbering_value(
                    collection,
                    getattr(models, table.django_name),
                    self,
                    parsed,
                    get_lock_dispatcher=autonumbering_lock_dispatcher
                )
            else:
                canonicalized = self.canonicalize(parsed)
            return canonicalized
        return parser

class Field(NamedTuple):
    size: int
    value: str
    inc: bool
    by_year: bool

    def can_autonumber(self) -> bool:
        return self.inc or self.by_year

    def wild_regexp(self) -> str:
        return re.escape(self.value)

    def value_regexp(self) -> str:
        return self.wild_regexp()

    def is_wild(self, value: str) -> bool:
        logger.debug("%s checking if value %s is wild", self, value)
        return bool(re.match("^%s$" % self.wild_regexp(), value) and not
                    re.match("^%s$" % self.value_regexp(), value))

    def wild_or_value_regexp(self) -> str:
        if self.can_autonumber():
            return f'{self.wild_regexp()}|{self.value_regexp()}'
        else:
            return self.value_regexp()

    def canonicalize(self, value: str) -> str:
        return value

class NumericField(Field):
    def __new__(cls, size, value=None, inc=False, by_year=False):
        value = size * '#'
        return Field.__new__(cls, size, value, inc, by_year)

    def value_regexp(self) -> str:
        return r'[0-9]{%d}' % self.size

class YearField(Field):
    def value_regexp(self) -> str:
        return r'[0-9]{%d}' % self.size

class AlphaNumField(Field):
    def value_regexp(self) -> str:
        return r'[a-zA-Z0-9]{%d}' % self.size

class AnyCharField(Field):
    def value_regexp(self) -> str:
        return r'.{%d}' % self.size

class RegexField(Field):
    def value_regexp(self) -> str:
        pattern = self.value
        if pattern.startswith('/'):
            pattern = pattern[1:]
        if pattern.startswith('^'):
            pattern = pattern[1:]
        if pattern.endswith('/'):
            pattern = pattern[:-1]
        if pattern.endswith('$'):
            pattern = pattern[:-1]
        return pattern

class AlphaField(Field):
    def value_regexp(self) -> str:
        return r'[a-zA-Z]{%d}' % self.size

class ConstantField(Field):
    def is_wild(self, value: str) -> bool:
        return False

    def value_regexp(self) -> str:
        return self.wild_regexp()

class SeparatorField(Field):
    def is_wild(self, value: str) -> bool:
        return False

    def value_regexp(self) -> str:
        return self.wild_regexp()

class CNNField(NumericField):
    # CNN stands for Catalog Number Numeric, Specify's numeric catalog number formatter.
    def __new__(cls):
        return NumericField.__new__(cls, size=9, inc=9)

    def value_regexp(self) -> str:
        return r'[0-9]{0,%d}' % self.size

    def canonicalize(self, value: str) -> str:
        return value.zfill(self.size)

def get_uiformatter_by_name(collection, user, formatter_name: str) -> UIFormatter | None:
    xml, _, __ = get_app_resource(collection, user, "UIFormatters")
    node = next(
        (node for node in ElementTree.XML(xml).iter('format') if node.get('name') == formatter_name),
        None,
    )
    if node is None:
        return None
    alternatives = read_alternatives(node)
    external = node.find('external')
    if external is not None and external.text is not None:
        name = external.text.split('.')[-1]
        if name == 'CatalogNumberUIFieldFormatter':
            return UIFormatter(
                'CollectionObject',
                'CatalogNumber',
                [CNNField()],
                formatter_name,
                alternatives,
            )
        else:
            return None
    else:
        field_nodes = node.findall('field')
        fields = list(map(new_field, field_nodes))
        input_template = None
        if alternatives:
            template_parts = []
            for field, field_node in zip(fields, field_nodes):
                if isinstance(field, YearField) and field.value == 'YEAR':
                    template_parts.append(str(date.today().year))
                elif isinstance(field, RegexField):
                    template_parts.append(field_node.get('pattern') or field.value or '')
                else:
                    template_parts.append(field.value or '')
            input_template = ''.join(template_parts)
        return UIFormatter(
            model_name = node.attrib['class'].split('.')[-1],
            field_name = node.attrib.get('fieldname') or node.attrib['fieldName'],
            fields = fields,
            format_name = formatter_name,
            alternatives = alternatives,
            input_template = input_template,
        )

def read_alternatives(format_node: ElementTree.Element) -> tuple[re.Pattern[str], ...]:
    patterns = []
    for alternative in format_node.findall('alternative'):
        fields = list(map(new_field, alternative.findall('field')))
        if not fields:
            continue
        # Only the main format accepts placeholders. Noncapturing groups keep
        # regex alternation inside its part without shifting backreferences.
        pattern = ''.join(f'(?:{field.value_regexp()})' for field in fields)
        try:
            patterns.append(re.compile(pattern))
        except re.error:
            logger.warning("Invalid alternative in formatter %r", format_node.get('name'))
    return tuple(patterns)

def new_field(node) -> Field:
    Field = {
        'constant': ConstantField,
        'alpha': AlphaField,
        'numeric': NumericField,
        'year': YearField,
        'alphanumeric': AlphaNumField,
        'anychar': AnyCharField,
        'regex': RegexField,
        'separator': SeparatorField
        }[node.attrib['type']]
    return Field(
        size = int(node.attrib['size']) if 'size' in node.attrib else None,
        value = node.attrib.get('value', None),
        inc = node.attrib.get('inc', 'false') == 'true',
        by_year = node.attrib.get('byyear', 'false') == 'true')

def get_uiformatters(collection, obj, user, field_names: set[str] | None = None) -> list[UIFormatter]:
    tablename = obj.__class__.__name__
    is_collection_object = tablename.lower() == 'collectionobject'
    assignments = Item.objects.filter(
        container__discipline=collection.discipline,
        container__name=tablename.lower(),
        format__isnull=False,
    ).exclude(container__name='collectionobject', name='catalognumber')
    if field_names is not None:
        assignments = assignments.filter(name__in=field_names)

    uiformatters = [
        formatter._replace(model_name=tablename, field_name=field_name)
        for field_name, format_name in assignments.values_list('name', 'format')
        if (formatter := get_uiformatter_by_name(collection, user, format_name)) is not None
    ]
    if is_collection_object and (field_names is None or 'catalognumber' in field_names):
        cat_num_format = getattr(getattr(obj, 'collectionobjecttype', None), 'catalognumberformatname', None)
        cat_num_formatter = get_catalognumber_format(collection, cat_num_format, user)
        if cat_num_formatter is not None:
            uiformatters.append(cat_num_formatter)

    logger.debug("uiformatters for %s: %s", tablename, uiformatters)
    return uiformatters

def get_uiformatter(
    collection,
    tablename: str,
    fieldname: str,
    format_name: str | None = None,
    user=None,
) -> UIFormatter | None:

    if tablename.lower() == "collectionobject" and fieldname.lower() == "catalognumber":
        formatter = (
            get_uiformatter_by_name(collection, user, format_name)
            if format_name is not None
            else get_catalognumber_format(collection, None, user)
        )
    else:
        try:
            field_format = Item.objects.get(
                container__discipline=collection.discipline,
                container__name=tablename.lower(),
                name=fieldname.lower(),
                format__isnull=False).format
        except ObjectDoesNotExist:
            return None
        formatter = get_uiformatter_by_name(collection, user, field_format)

    return (
        formatter._replace(model_name=tablename, field_name=fieldname)
        if formatter is not None else None
    )

def get_catalognumber_format(
    collection, format_name: str | None, user
) -> UIFormatter | None:
    formatter = get_uiformatter_by_name(collection, user, format_name) if format_name else None
    if formatter is None:
        formatter = get_uiformatter_by_name(collection, user, collection.catalognumformatname)
    return (
        formatter._replace(model_name='CollectionObject', field_name='CatalogNumber')
        if formatter is not None else None
    )
