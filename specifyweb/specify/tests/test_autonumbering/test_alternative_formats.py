from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch
from xml.etree import ElementTree

from specifyweb.backend.workbench.upload.parsing import WorkBenchParseFailure, parse_value
from specifyweb.backend.workbench.upload.scoping import extend_columnoptions
from specifyweb.backend.workbench.upload.upload import do_upload
from specifyweb.backend.workbench.upload.upload_plan_schema import parse_column_options
from specifyweb.backend.workbench.upload.upload_result import ParseFailures, Uploaded
from specifyweb.backend.workbench.upload.upload_table import UploadTable
from specifyweb.specify.api.crud import post_resource, put_resource
from specifyweb.specify.api.serializers import uri_for_model
from specifyweb.specify.models import (
    Accession, Collectionobject, Spappresource, Spappresourcedata,
    Spappresourcedir, Splocalecontainer, Splocalecontaineritem,
)
from specifyweb.specify.tests.test_api import ApiTests
from specifyweb.specify.utils.uiformatters import (
    AutonumberOverflowException, FormatMismatch, get_catalognumber_format, get_uiformatter, read_formatter,
)


NUMERIC = '<external>CatalogNumberUIFieldFormatter</external>'
STRING = '<external>CatalogNumberStringUIFieldFormatter</external>'
PREFIXED = '<field type="constant" value="HERP-" size="5"/><field type="numeric" size="9" inc="true"/>'


def definitions(primary, alternative=''):
    extra = f'<alternative>{alternative}</alternative>' if alternative else ''
    return f"""<formats>
      <format name="test" class="CollectionObject" fieldname="catalogNumber">{primary}{extra}</format>
      <format name="CatalogNumberString">{STRING}</format>
    </formats>""", 'text/xml', None


class CatalogFormats(TestCase):
    def test_only_requested_parts_advance(self):
        digits = '<field type="numeric" size="2" inc="true"/>'
        xml = definitions(digits + '<field type="separator" value="-"/>' + digits)[0]
        formatter = read_formatter(ElementTree.fromstring(xml)[0])
        for request, expected in [('01-##', '01-08'), ('##-07', '02-07'), ('##-##', '02-08')]:
            result = formatter.fill_vals_after('01-07', formatter.parse(request))
            self.assertEqual(''.join(result), expected)

    @patch('specifyweb.specify.utils.uiformatters.get_app_resource', return_value=definitions(NUMERIC))
    def test_workbench_respects_unrestricted_type(self, resource):
        from specifyweb.backend.workbench.upload.scoping import get_or_defer_formatter
        cot = SimpleNamespace(name='Legacy', catalognumberformatname='CatalogNumberString')
        collection = SimpleNamespace(catalognumformatname='test', cotypes=SimpleNamespace(all=lambda: [cot]))
        mapping = {'collectionobjecttype': SimpleNamespace(wbcols={'name': parse_column_options('Type')})}
        self.assertIsNone(get_or_defer_formatter(
            collection, 'CollectionObject', 'catalogNumber', {'Type': 'Legacy'}, mapping
        ))

    @patch('specifyweb.specify.utils.uiformatters.get_app_resource', return_value=definitions(NUMERIC))
    @patch('specifyweb.specify.utils.uiformatters.Item.objects.filter')
    def test_missing_collection_default_uses_schema_assignment(self, items, resource):
        items.return_value.values_list.return_value.first.return_value = 'test'
        collection = SimpleNamespace(catalognumformatname='', discipline=None)
        self.assertEqual(get_catalognumber_format(collection, None, None).value(), '#########')
        self.assertIsNone(get_catalognumber_format(collection, 'CatalogNumberString', None))

    def test_standalone_regex_preserves_group_numbers(self):
        xml = definitions(r'<field type="regex" value="([A-Z])\1"/>')[0]
        formatter = read_formatter(ElementTree.fromstring(xml)[0])
        self.assertEqual(formatter.parse_input("AA")[1], ("AA",))
        with self.assertRaises(FormatMismatch):
            formatter.parse_input("AB")
        invalid = definitions('<field type="regex" value="("/>')[0]
        with self.assertRaises(FormatMismatch):
            read_formatter(ElementTree.fromstring(invalid)[0]).parse_input("AA")

    def test_abbreviations_must_be_unique(self):
        xml = definitions('<field type="numeric" size="3"/>', '<field type="numeric" size="5"/>')[0]
        formatter = read_formatter(ElementTree.fromstring(xml)[0])
        with self.assertRaisesRegex(FormatMismatch, "Ambiguous"):
            formatter.parse_input("7")
        self.assertEqual(formatter.parse_input("007")[1], ("007",))
        self.assertEqual(formatter.parse_input("1234")[1], ("01234",))

    def test_regex_sequence_bounds_and_strict_alternatives(self):
        xml = definitions(r'<field type="regex" inc="true" value="^ABC-\d{3}$"/>',
                          '<field type="regex" value="OLD-[0-9]+"/>')[0]
        formatter = read_formatter(ElementTree.fromstring(xml)[0])
        self.assertEqual(formatter.autonumber_placeholder(), 'ABC-###')
        self.assertEqual(formatter.fill_vals_no_prior(['ABC-###']), ['ABC-001'])
        self.assertEqual(formatter.fill_vals_after('ABC-009'), ['ABC-010'])
        with self.assertRaises(AutonumberOverflowException):
            formatter.fill_vals_after('ABC-999')
        self.assertEqual(formatter.parse_input('OLD-12')[1], ('OLD-12',))
        with self.assertRaises(FormatMismatch):
            formatter.parse_input('ABC-12')

    def test_variable_width_regex_cannot_increment(self):
        xml = definitions('<field type="regex" inc="true" value="^MNHN[0-9]+$"/>')[0]
        formatter = read_formatter(ElementTree.fromstring(xml)[0])
        self.assertIsNone(formatter.autonumber_placeholder())
        self.assertEqual(formatter.parse_input("MNHN123")[1], ("MNHN123",))
        with self.assertRaises(FormatMismatch):
            formatter.parse_input("MNHN###")


    @patch('specifyweb.specify.utils.uiformatters.get_app_resource', return_value=definitions(NUMERIC))
    def test_string_override_disables_numeric_inheritance(self, resource):
        collection = SimpleNamespace(catalognumformatname='test')
        self.assertIsNone(get_catalognumber_format(collection, 'CatalogNumberString', None))
        self.assertEqual(get_catalognumber_format(collection, None, None).value(), '#########')
        self.assertEqual(get_catalognumber_format(collection, 'missing', None).value(), '#########')

    @patch('specifyweb.specify.utils.uiformatters.get_app_resource')
    def test_numeric_exports_require_exclusively_numeric_definitions(self, resource):
        from specifyweb.specify.utils.uiformatters import all_numeric_catnum_formats
        types = []
        collection = SimpleNamespace(catalognumformatname='test', cotypes=SimpleNamespace(all=lambda: types))
        resource.return_value = definitions(NUMERIC)
        self.assertTrue(all_numeric_catnum_formats(collection))
        types.append(SimpleNamespace(id=1, catalognumberformatname='CatalogNumberString'))
        self.assertFalse(all_numeric_catnum_formats(collection))
        types.clear()
        resource.return_value = definitions(NUMERIC, PREFIXED)
        self.assertFalse(all_numeric_catnum_formats(collection))

    @patch('specifyweb.specify.utils.uiformatters.get_app_resource')
    def test_portal_declares_mixed_catalog_numbers_as_strings(self, resource):
        from specifyweb.backend.stored_queries.web_portal_export import _portal_solr_type
        collection = SimpleNamespace(catalognumformatname='test', cotypes=SimpleNamespace(all=lambda: []))
        spec = SimpleNamespace(table=SimpleNamespace(name='CollectionObject'),
                               get_field=lambda: SimpleNamespace(name='catalogNumber', is_relationship=False))
        field = SimpleNamespace(fieldspec=spec, format_name='test')
        resource.return_value = definitions(NUMERIC, PREFIXED)
        self.assertEqual(_portal_solr_type(field, collection, None), 'string')
        resource.return_value = definitions(NUMERIC)
        self.assertEqual(_portal_solr_type(field, collection, None), 'pint')


class TestCatalogNumberFormats(ApiTests):
    def setUp(self):
        super().setUp()
        resource = patch(
            "specifyweb.specify.utils.uiformatters.get_app_resource",
            return_value=(r"""
                <formats>
                  <format name="test" class="CollectionObject" fieldName="catalogNumber">
                    <field type="constant" size="8" value="MNHN-IC-"/>
                    <field type="numeric" size="9" inc="true"/>
                    <alternative><field type="regex" value="^MNHN-AC-1893-[0-9]{4}$"/></alternative>
                    <alternative><field type="regex" value="^MNHN-IC-[0-9]{1,8}$"/></alternative>
                  </format>
                </formats>
            """, "text/xml", None),
        )
        resource.start()
        self.addCleanup(resource.stop)

    def create_object(self, value):
        return post_resource(self.collection, self.agent, "collectionobject", {
            "collection": uri_for_model("collection", self.collection.id),
            "catalognumber": value,
        })

    @patch('specifyweb.specify.utils.uiformatters.get_app_resource',
           return_value=definitions('<field type="regex" inc="true" value="^MNHN[0-9]{8}$"/>'))
    def test_regex_sequence_ignores_manual_identifiers(self, resource):
        formatter = get_catalognumber_format(self.collection, 'test', self.specifyuser)
        self.assertEqual(formatter.autonumber_placeholder(), 'MNHN########')
        for value in ('MNHN00000001', 'MNHN-A-123', 'MNHN9999', 'MNHN999999999',
                      'OTHER99999999', 'mnhn99999999', 'MNHN99999999X', 'MNHN####'):
            self.assertEqual(self.create_object(value).catalognumber, value)
        self.assertEqual(self.create_object('MNHN########').catalognumber, 'MNHN00000002')
        self.assertFalse(formatter.needs_autonumber(formatter.parse_input('MNHN########\n')[1]))

    def test_blank_optional_child_does_not_request_a_number(self):
        child = UploadTable(name="Collectionobject", wbcols={
            "catalognumber": parse_column_options("Number"), "text1": parse_column_options("Code"),
        }, static={}, toOne={}, toMany={})
        plan = UploadTable(name="Preparation", wbcols={}, static={}, toOne={"collectionobject": child}, toMany={})
        for code, expected in [(" ", None), ("sample", "MNHN-IC-#########")]:
            scoped = plan.apply_scoping(self.collection, row={"Number": "", "Code": code})
            self.assertEqual(scoped.toOne["collectionobject"].wbcols["catalognumber"].default, expected)

    def test_sibling_bindings_reserve_distinct_numbers(self):
        from specifyweb.specify.utils.autonumbering import AutonumberingLockDispatcher
        with AutonumberingLockDispatcher() as locks:
            options = extend_columnoptions(parse_column_options("Number"), self.collection,
                                           "CollectionObject", "catalognumber", lock_dispatcher=lambda: locks)
            numbers = [parse_value("CollectionObject", "catalognumber", "", options).upload["catalognumber"]
                       for _ in range(2)]
            self.assertEqual(numbers, ["MNHN-IC-000000001", "MNHN-IC-000000002"])

    def test_padded_create_update_and_workbench(self):
        with patch('specifyweb.specify.utils.uiformatters.get_app_resource',
                   return_value=definitions(NUMERIC, PREFIXED)):
            obj = self.create_object('HERP-10')
            self.assertEqual(obj.catalognumber, 'HERP-000000010')
            edited = put_resource(self.collection, self.agent, 'collectionobject', obj.id, obj.version, {
                'catalognumber': 'HERP-11',
            })
            self.assertEqual(edited.catalognumber, 'HERP-000000011')
            options = extend_columnoptions(parse_column_options("Catalog Number"), self.collection,
                                           "CollectionObject", "catalognumber")
            result = parse_value("CollectionObject", "catalognumber", "HERP-12", options)
            self.assertEqual(result.upload, {"catalognumber": "HERP-000000012"})

    def test_legacy_numbers_do_not_advance_the_primary_sequence(self):
        Collectionobject.objects.create(
            collection=self.collection,
            catalognumber="MNHN-IC-000123458",
        )
        short = self.create_object("MNHN-IC-99999999")
        legacy = self.create_object("MNHN-AC-1893-0412")
        self.assertEqual(short.catalognumber, "MNHN-IC-99999999")
        self.assertEqual(legacy.catalognumber, "MNHN-AC-1893-0412")
        generated = self.create_object("MNHN-IC-#########")
        self.assertEqual(generated.catalognumber, "MNHN-IC-000123459")

    def test_api_allows_editing_legacy_records_and_rejects_unlisted_changes(self):
        obj = Collectionobject.objects.create(
            collection=self.collection,
            catalognumber="MNHN-AC-1893-0412",
        )
        edited = put_resource(self.collection, self.agent, "collectionobject", obj.id, obj.version, {
            "remarks": "New determination",
            "catalognumber": obj.catalognumber,
        })
        self.assertEqual(edited.remarks, "New determination")
        updated = put_resource(self.collection, self.agent, "collectionobject", obj.id, edited.version, {
            "catalognumber": "MNHN-AC-1893-0413",
        })
        self.assertEqual(updated.catalognumber, "MNHN-AC-1893-0413")
        with self.assertRaises(FormatMismatch):
            put_resource(self.collection, self.agent, "collectionobject", obj.id, updated.version, {
                "catalognumber": "MNHN-AC-1893-41",
            })
        with self.assertRaises(FormatMismatch):
            self.create_object("MNHN-AC-1893-41")

    def test_workbench_preserves_an_alternative_number_and_rejects_partial_matches(self):
        options = extend_columnoptions(parse_column_options("Catalog Number"), self.collection,
                                       "CollectionObject", "catalognumber")
        alternative = parse_value("CollectionObject", "catalognumber", "MNHN-AC-1893-0412", options)
        self.assertEqual(alternative.upload, {"catalognumber": "MNHN-AC-1893-0412"})
        rejected = parse_value("CollectionObject", "catalognumber", "X-MNHN-AC-1893-0412", options)
        self.assertIsInstance(rejected, WorkBenchParseFailure)
        self.assertEqual(rejected.message, "formatMismatch")

    def test_workbench_numbers_blank_rows_in_order_without_reserving_during_validation(self):
        plan = UploadTable(
            name="Collectionobject",
            wbcols={"catalognumber": parse_column_options("Catalog Number")},
            static={}, toOne={}, toMany={},
        )
        rows = [
            {"Catalog Number": ""},
            {"Catalog Number": "MNHN-IC-99999999"},
            {"Catalog Number": "MNHN-AC-1893-41"},
            {"Catalog Number": ""},
        ]
        do_upload(self.collection, rows, plan, self.agent.id, no_commit=True)
        results = do_upload(self.collection, rows, plan, self.agent.id)
        numbers = []
        for result in results:
            if isinstance(result.record_result, Uploaded):
                obj = Collectionobject.objects.get(id=result.record_result.get_id())
                numbers.append(obj.catalognumber)
            else:
                self.assertIsInstance(result.record_result, ParseFailures)

        self.assertIsInstance(results[2].record_result, ParseFailures)
        self.assertEqual(numbers, ["MNHN-IC-000000001", "MNHN-IC-99999999", "MNHN-IC-000000002"])

    def test_only_full_matches_are_accepted(self):
        formatter = get_catalognumber_format(self.collection, None, self.specifyuser)
        self.assertIsNotNone(formatter)
        self.assertEqual(len(formatter.alternatives), 2)
        self.assertEqual(formatter.parse_input("MNHN-IC-99999999")[1], ("MNHN-IC-99999999",))
        self.assertEqual(formatter.parse_input("MNHN-IC-000123458")[1], ("MNHN-IC-", "000123458"))
        with self.assertRaises(FormatMismatch):
            formatter.parse_input("MNHN-AC-1893-0412\n")

    def test_next_catalog_number_preview_does_not_reserve_a_number(self):
        self.create_object("MNHN-IC-99999999")
        self.client.force_login(self.specifyuser)
        for _ in range(2):
            response = self.client.get("/series/next_autonumber/", {
                "formatter": "test",
                "placeholder": "MNHN-IC-#########",
            })
            self.assertEqual(response.json(), {"value": "MNHN-IC-000000001"})
        self.assertEqual(self.create_object("MNHN-IC-#########").catalognumber, "MNHN-IC-000000001")


class TestFieldFormats(ApiTests):
    def setUp(self):
        super().setUp()
        container = Splocalecontainer.objects.create(
            discipline=self.discipline, schematype=0, name="accession",
        )
        for name in ("accessionnumber", "text1"):
            Splocalecontaineritem.objects.create(container=container, name=name, format="AccDemo")
        resource = patch(
            "specifyweb.specify.utils.uiformatters.get_app_resource",
            return_value=("""
                <formats>
                  <format name="AccDemo" class="Accession" fieldName="accessionNumber">
                    <field type="constant" size="4" value="ACC-"/>
                    <field type="numeric" size="3" inc="true"/>
                    <alternative>
                      <field type="constant" size="4" value="OLD-"/>
                      <field type="numeric" size="3" inc="true"/>
                    </alternative>
                  </format>
                </formats>
            """, "text/xml", None),
        )
        resource.start()
        self.addCleanup(resource.stop)
        Accession.objects.create(division=self.division, accessionnumber="ACC-500", text1="ACC-020")

    def test_preview_and_create_use_independent_sequences_per_field(self):
        self.client.force_login(self.specifyuser)
        response = self.client.get("/series/next_autonumber/", {
            "formatter": "AccDemo", "placeholder": "ACC-###",
        })
        self.assertEqual(response.json(), {"value": "ACC-501"})
        obj = post_resource(self.collection, self.agent, "accession", {
            "division": uri_for_model("division", self.division.id),
            "accessionnumber": "ACC-###", "text1": "ACC-###",
        })
        self.assertEqual((obj.accessionnumber, obj.text1), ("ACC-501", "ACC-021"))

    @patch('specifyweb.specify.utils.uiformatters.get_app_resource', return_value=("""
        <formats><format name="GiftNumber" class="Gift" fieldname="giftNumber">
          <field type="alphanumeric" size="1" value="G"/>
          <field type="separator" size="1" value="-"/>
          <field type="numeric" size="3" inc="true"/>
          <alternative><field type="regex" size="12" value="^MNHN[0-9]{8}$" inc="true"/></alternative>
        </format></formats>
    """, 'text/xml', None))
    def test_gift_number_regex_alternative(self, resource):
        container = Splocalecontainer.objects.create(
            discipline=self.discipline, schematype=0, name='gift',
        )
        Splocalecontaineritem.objects.create(container=container, name='giftNumber', format='GiftNumber')

        def create(number):
            return post_resource(self.collection, self.agent, 'gift', {
                'discipline': uri_for_model('discipline', self.discipline.id),
                'giftnumber': number,
            }).giftnumber

        self.assertEqual(create('MNHN########'), 'MNHN00000001')
        self.assertEqual(create('G-###'), 'G-001')
        self.assertEqual(create('MNHN########'), 'MNHN00000002')

    def test_query_formatter_overrides_field_assignment(self):
        from specifyweb.backend.stored_queries.query_ops import QueryOps

        with patch('specifyweb.specify.utils.uiformatters.get_app_resource', return_value=("""
            <formats><format name="Other" class="Accession" fieldname="accessionNumber">
              <field type="constant" size="2" value="B-"/>
              <field type="numeric" size="4"/>
            </format></formats>
        """, 'text/xml', None)):
            selected = get_uiformatter(self.collection, 'Accession', 'accessionNumber', 'Other')
            self.assertEqual(QueryOps(selected).format('B-7'), 'B-0007')
        default = get_uiformatter(self.collection, 'Accession', 'accessionNumber')
        self.assertEqual(QueryOps(default).format('OLD-7'), 'OLD-007')

    def test_reused_formatter_validates_the_edited_field(self):
        obj = post_resource(self.collection, self.agent, "accession", {
            "division": uri_for_model("division", self.division.id),
            "accessionnumber": "OLD-007", "text1": "OLD-008",
        })
        edited = put_resource(self.collection, self.agent, "accession", obj.id, obj.version, {
            "text1": "OLD-009",
        })
        self.assertEqual((edited.accessionnumber, edited.text1), ("OLD-007", "OLD-009"))
        for value in ("OLD-0009", "ACC-##", "OLD-####"):
            with self.assertRaises(FormatMismatch):
                put_resource(self.collection, self.agent, "accession", obj.id, edited.version, {
                    "text1": value,
                })

    def test_switch_formats_on_edit_allocates_only_changed_fields(self):
        obj = Accession.objects.create(
            division=self.division, accessionnumber="OLD-002", text1="OLD-009",
        )
        with patch("specifyweb.specify.api.crud.auditlog.update") as audit:
            edited = put_resource(self.collection, self.agent, "accession", obj.id, obj.version, {
                "text1": "ACC-###",
            })
        obj.refresh_from_db()
        self.assertEqual((obj.accessionnumber, obj.text1), ("OLD-002", "ACC-021"))
        self.assertEqual(audit.call_args.args[-1], [
            {"field_name": "text1", "old_value": "OLD-009", "new_value": "ACC-021"},
        ])
        edited = put_resource(self.collection, self.agent, "accession", obj.id, edited.version, {
            "accessionnumber": "ACC-###", "text1": "OLD-###",
        })
        self.assertEqual((edited.accessionnumber, edited.text1), ("ACC-501", "OLD-001"))

    def test_workbench_generates_a_blank_and_preserves_a_legacy_value(self):
        plan = UploadTable(
            name="Accession",
            wbcols={"accessionnumber": parse_column_options("Number"), "text1": parse_column_options("Code")},
            static={}, toOne={}, toMany={},
        )
        results = do_upload(self.collection, [{"Number": "", "Code": "OLD-007"}], plan, self.agent.id)
        self.assertIsInstance(results[0].record_result, Uploaded)
        obj = Accession.objects.get(id=results[0].record_result.get_id())
        self.assertEqual((obj.accessionnumber, obj.text1), ("ACC-501", "OLD-007"))

    def test_preview_and_save_second_sequence_on_reused_field(self):
        Accession.objects.create(division=self.division, accessionnumber="OLD-008", text1="OLD-050")
        self.client.force_login(self.specifyuser)
        response = self.client.get("/series/next_autonumber/", {
            "formatter": "AccDemo", "placeholder": "OLD-###",
        })
        self.assertEqual(response.json(), {"value": "OLD-009"})
        obj = post_resource(self.collection, self.agent, "accession", {
            "division": uri_for_model("division", self.division.id),
            "accessionnumber": "OLD-###", "text1": "OLD-###",
        })
        self.assertEqual((obj.accessionnumber, obj.text1), ("OLD-009", "OLD-051"))

    def test_interleaved_workbench_sequences(self):
        plan = UploadTable(
            name="Accession", wbcols={"accessionnumber": parse_column_options("Code")},
            static={}, toOne={}, toMany={},
        )
        rows = [{"Code": code} for code in ("OLD-###", "", "OLD-###", "ACC-###")]
        results = do_upload(self.collection, rows, plan, self.agent.id)
        numbers = [Accession.objects.get(id=result.record_result.get_id()).accessionnumber
                   for result in results]
        self.assertEqual(numbers, ["OLD-001", "ACC-501", "OLD-002", "ACC-502"])

    def test_reject_overlapping_definitions_before_allocation(self):
        for other in (
            '<field type="numeric" inc="true" size="3"/>',
            '<field type="constant" value="1"/><field type="numeric" inc="true" size="2"/>',
            '<field type="regex" value="[0-9]{2,4}"/>',
            '<field type="constant" value="###"/>',
        ):
            xml = f"""<formats><format name="test" class="CollectionObject" fieldName="catalogNumber">
                <field type="numeric" size="3" inc="true"/>
                <alternative>{other}</alternative></format></formats>"""
            with self.subTest(other=other), patch(
                "specifyweb.specify.utils.uiformatters.get_app_resource", return_value=(xml, None, None)
            ), self.assertRaisesRegex(FormatMismatch, "overlap"):
                get_catalognumber_format(self.collection, "test", self.specifyuser)

    def test_resource_save_rejects_overlapping_alternatives(self):
        directory = Spappresourcedir.objects.create(collection=self.collection, ispersonal=False)
        resource = Spappresource.objects.create(
            spappresourcedir=directory, specifyuser=self.specifyuser,
            level=0, name="UIFormatters", mimetype="text/xml",
        )
        xml = b"""<formats><format name="test" class="Accession" fieldName="accessionNumber">
            <field type="constant" value="OLD"/>
            <alternative><field type="numeric" size="3" inc="true"/></alternative>
            <alternative><field type="regex" value="^[0-9]{1,4}$"/></alternative>
        </format></formats>"""
        with self.assertRaisesRegex(FormatMismatch, "Formats 2 and 3 overlap"):
            Spappresourcedata.objects.create(spappresource=resource, data=xml)

    def test_first_automatic_format_after_manual_format_is_default(self):
        xml = """<formats><format name="test" class="CollectionObject" fieldName="catalogNumber">
            <field type="constant" value="OLD"/>
            <alternative><field type="numeric" size="3" inc="true"/></alternative>
            <alternative><field type="numeric" size="5" inc="true"/></alternative>
        </format></formats>"""
        with patch("specifyweb.specify.utils.uiformatters.get_app_resource", return_value=(xml, None, None)):
            formatter = get_catalognumber_format(self.collection, "test", self.specifyuser)
        self.assertEqual(formatter.autonumber_placeholder(), "###")


class TestUpdateCompatibility(ApiTests):
    def test_changing_only_the_type_preserves_a_legacy_number(self):
        obj = Collectionobject.objects.create(collection=self.collection, catalognumber='legacy')
        with patch('specifyweb.specify.utils.uiformatters.get_app_resource', return_value=(
            '<formats><format name="test"><external>CatalogNumberUIFieldFormatter</external>'
            '<alternative><field type="constant" size="1" value="A"/></alternative></format></formats>',
            'text/xml', None,
        )):
            updated = put_resource(self.collection, self.agent, 'collectionobject', obj.id, obj.version, {
                'collectionobjecttype': uri_for_model('collectionobjecttype', self.collectionobjecttype.id),
            })
        self.assertEqual(updated.catalognumber, 'legacy')
        self.assertEqual(updated.collectionobjecttype_id, self.collectionobjecttype.id)

    def test_single_numeric_edit_allocates_instead_of_storing_hashes(self):
        obj = Collectionobject.objects.create(collection=self.collection, catalognumber='000000010')
        with patch('specifyweb.specify.utils.uiformatters.get_app_resource', return_value=definitions(NUMERIC)):
            updated = put_resource(self.collection, self.agent, 'collectionobject', obj.id, obj.version, {
                'catalognumber': '#########',
            })
        updated.refresh_from_db()
        self.assertEqual(updated.catalognumber, '000000011')
