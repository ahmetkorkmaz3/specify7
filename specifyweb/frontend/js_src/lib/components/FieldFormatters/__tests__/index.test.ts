import { mockTime, requireContext } from '../../../tests/helpers';
import { fieldFormatterToParser } from '../../../utils/parser/definitions';
import { parseValue } from '../../../utils/parser/parse';
import { localized } from '../../../utils/types';
import { getField } from '../../DataModel/helpers';
import { tables } from '../../DataModel/tables';
import { syncers } from '../../Syncer/syncers';
import { toSimpleXmlNode, xmlToJson } from '../../Syncer/xmlToJson';
import { updateXml } from '../../Syncer/xmlToString';
import { xmlToSpec } from '../../Syncer/xmlUtils';
import {
  fetchContext,
  fieldFormatterTypeMapper,
  getUiFormatters,
  resolveFieldFormatter,
  UiFormatter,
} from '..';
import { exportsForTests, fieldFormattersSpec } from '../spec';

const { trimRegexString } = exportsForTests;

test('regular expression anchors and JavaScript slashes are removed', () => {
  expect(trimRegexString('/^ABC-\\d{3}$/')).toBe('ABC-\\d{3}');
  expect(trimRegexString('^ABC-\\d{3}$')).toBe('ABC-\\d{3}');
  expect(trimRegexString('ABC-\\d{3}')).toBe('ABC-\\d{3}');
});

mockTime();
requireContext();

test('catalog numbers use the primary format first, then whole tolerance rules', () => {
  const xml = new DOMParser().parseFromString(
    `<formats>
      <format name="CatalogNumberNumeric" system="true">
        <external>edu.ku.brc.specify.ui.CatalogNumberUIFieldFormatter</external>
        <tolerance name="Short numbers" pattern="[0-9]{1,8}"/>
        <tolerance name="Legacy series" pattern="MNHN-(AC|IC)-[0-9]{4}" example="MNHN-AC-0412"/>
        <tolerance name="Repeated prefix" pattern="(MNHN)-\\1-[0-9]{4}"/>
      </format>
    </formats>`,
    'text/xml'
  );
  const xmlSpec = fieldFormattersSpec();
  const syncer = syncers.object(xmlSpec);
  const parsed = syncer.serializer(
    toSimpleXmlNode(xmlToJson(xml.documentElement))
  );
  const [spec] = parsed.fieldFormatters;
  const updatedRules = [
    ...spec.toleranceRules.slice(1),
    {
      name: localized('Series B'),
      pattern: localized('B-[0-9]+'),
      example: localized('B-12'),
    },
  ];
  const roundTripped = new DOMParser().parseFromString(
    updateXml(
      syncer.deserializer({
        ...parsed,
        fieldFormatters: [{ ...spec, toleranceRules: updatedRules }],
      })
    ),
    'text/xml'
  );
  const savedRules = xmlToSpec(roundTripped.documentElement, xmlSpec)
    .fieldFormatters[0].toleranceRules;
  expect(
    savedRules.map(({ name, pattern, example }) => [name, pattern, example])
  ).toEqual(
    updatedRules.map(({ name, pattern, example }) => [name, pattern, example])
  );
  const formatter = resolveFieldFormatter(spec, 0)!;
  const parser = fieldFormatterToParser({}, formatter);

  expect(parser.value).toBe('#########');
  expect(parser.pattern).toBeUndefined();
  expect(parseValue(parser, undefined, '4')).toMatchObject({
    isValid: true,
    parsed: '000000004',
  });
  expect(parseValue(parser, undefined, 'MNHN-AC-0412')).toMatchObject({
    isValid: true,
    parsed: 'MNHN-AC-0412',
  });
  expect(formatter.format('MNHN-IC-0412')).toBe('MNHN-IC-0412');
  expect(formatter.format('MNHN-MNHN-0412')).toBe('MNHN-MNHN-0412');
  expect(formatter.format('MNHN-IC-0412\n')).toBeUndefined();
  expect(parseValue(parser, undefined, 'MNHN-AC-41')).toMatchObject({
    isValid: false,
  });
});

test('the accession number field accepts whole matches from its tolerance rules', () => {
  const xml = new DOMParser().parseFromString(
    `<formats>
      <format name="AccessionDemo" system="false"
              class="edu.ku.brc.specify.datamodel.Accession" fieldname="accessionNumber">
        <field type="constant" size="4" value="ACC-"/>
        <field type="numeric" size="3" inc="true"/>
        <tolerance name="Legacy accession numbers" pattern="OLD-[0-9]{3}"/>
      </format>
    </formats>`,
    'text/xml'
  );
  const [definition] = xmlToSpec(
    xml.documentElement,
    fieldFormattersSpec()
  ).fieldFormatters;
  const formatter = resolveFieldFormatter(definition, 0)!;
  const parser = fieldFormatterToParser(definition.field!, formatter);

  expect(parser.value).toBe('ACC-###');
  expect(parseValue(parser, undefined, 'OLD-007')).toMatchObject({
    isValid: true,
    parsed: 'OLD-007',
  });
  expect(parseValue(parser, undefined, 'prefix-OLD-007')).toMatchObject({
    isValid: false,
  });
});

test('field formatters are fetched and parsed correctly', async () =>
  expect(fetchContext).resolves.toMatchSnapshot());

const getFormatter = (): UiFormatter | undefined =>
  getField(tables.CollectionObject, 'catalogNumber')?.getUiFormatter();

const getSecondFormatter = (): UiFormatter | undefined =>
  getUiFormatters().AccessionNumber;

describe('defaultValue', () => {
  test('catalog number', () =>
    expect(getFormatter()?.defaultValue).toBe('#########'));

  test('accession number', () =>
    expect(getSecondFormatter()?.defaultValue).toBe('2022-AA-###'));
});

describe('placeholder', () => {
  test('catalog number', () =>
    expect(getUiFormatters().CatalogNumberNumericRegex?.placeholder).toBe(
      '####[-A]'
    ));
  test('accession number', () =>
    expect(getSecondFormatter()?.placeholder).toBe('2022-AA-###'));
});

describe('regex', () => {
  test('catalog number', () =>
    expect(getFormatter()?.regex.source).toBe('^(#########|\\d{0,9})$'));
  test('accession number', () =>
    expect(getSecondFormatter()?.regex.source).toBe(
      '^(YEAR|\\d{4})(-)([a-zA-Z0-9]{2})(-)(###|\\d{3})$'
    ));
});

describe('format', () => {
  test('catalog number', () =>
    expect(getFormatter()?.format('4')).toBe('000000004'));

  test('overly long catalog number', () =>
    expect(getFormatter()?.format('0000000004')).toBeUndefined());

  test('invalid catalog number', () =>
    expect(getFormatter()?.format('a')).toBeUndefined());

  test('grouped regex preserves full value', () => {
    const formatter = new UiFormatter(
      false,
      localized('GroupedRegex'),
      [
        new fieldFormatterTypeMapper.regex({
          size: 1,
          placeholder: localized(
            '(CANB|CBG|CNS|JCT|QRS)-([0-9]{4})-([0-9]{3})'
          ),
          autoIncrement: false,
          byYear: false,
          regexPlaceholder: localized('eg. CANB-2024-001'),
        }),
      ],
      undefined,
      undefined,
      'GroupedRegex'
    );

    expect(formatter.format('CNS-2026-503')).toBe('CNS-2026-503');
    expect(formatter.format('CBG-1091-030')).toBe('CBG-1091-030');
    expect(formatter.format('CANB-2026-002')).toBe('CANB-2026-002');
  });

  test('numeric decimal depth regex formats full value', () => {
    const formatter = new UiFormatter(
      true,
      localized('NumericDecimalDepth'),
      [
        new fieldFormatterTypeMapper.regex({
          size: 9,
          placeholder: localized('(?:0|[1-9]\\d{0,3})(?:\\.\\d+)?'),
          autoIncrement: false,
          byYear: false,
          regexPlaceholder: localized(''),
        }),
      ],
      undefined,
      undefined,
      'NumericDecimalDepth'
    );

    expect(formatter.format('12.34')).toBe('12.34');
    expect(formatter.format('0')).toBe('0');
  });

  test('catalog number entry book regex formats full value', () => {
    const formatter = new UiFormatter(
      false,
      localized('CatalogNumberEntryBook'),
      [
        new fieldFormatterTypeMapper.regex({
          size: 9,
          placeholder: localized(
            '(?:[1-9]\\d{0,3})\\.(?:00[1-9]|0[1-9]\\d|100)[A-Za-z]?'
          ),
          autoIncrement: false,
          byYear: false,
          regexPlaceholder: localized('ex: 1.001 + {a,b,...} (opt.)'),
        }),
      ],
      undefined,
      undefined,
      'CatalogNumberEntryBook'
    );

    expect(formatter.format('1.001a')).toBe('1.001a');
    expect(formatter.format('9999.100')).toBe('9999.100');
  });
});
