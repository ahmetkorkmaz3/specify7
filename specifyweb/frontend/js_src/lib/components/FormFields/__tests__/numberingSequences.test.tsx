import React from 'react';

import { requireContext } from '../../../tests/helpers';
import { mount } from '../../../tests/reactUtils';
import { fieldFormatterToParser } from '../../../utils/parser/definitions';
import { tables } from '../../DataModel/tables';
import { resolveFieldFormatter } from '../../FieldFormatters';
import { fieldFormattersSpec } from '../../FieldFormatters/spec';
import { xmlToSpec } from '../../Syncer/xmlUtils';
import { UiField } from '../Field';

requireContext();

function renderField(existing?: string) {
  const resource = new tables.Accession.Resource(
    existing === undefined ? {} : { id: 1, text1: existing },
    { noBusinessRules: true }
  );
  const xml = new DOMParser().parseFromString(
    `<formats><format name="Test" system="false" class="Accession" fieldName="text1">
      <field type="constant" size="4" value="ACC-"/>
      <field type="numeric" size="3" inc="true"/>
      <alternative><field type="constant" size="4" value="OLD-"/><field type="numeric" size="3" inc="true"/></alternative>
      <alternative><field type="constant" size="4" value="REF-"/><field type="regex" size="3" value="[0-9]{1,3}" pattern="999"/></alternative>
    </format></formats>`,
    'text/xml'
  );
  const [definition] = xmlToSpec(
    xml.documentElement,
    fieldFormattersSpec()
  ).fieldFormatters;
  const field = tables.Accession.strictGetLiteralField('text1');
  const parser = fieldFormatterToParser(
    field,
    resolveFieldFormatter(definition, 0)!
  );
  const { getByRole, user } = mount(
    <UiField
      field={field}
      id="number"
      name="text1"
      parser={parser}
      resource={resource}
    />
  );
  return {
    resource,
    input: getByRole('textbox'),
    select: getByRole('combobox'),
    user,
  };
}

test('choosing another sequence updates the new record placeholder', async () => {
  const { resource, input, select, user } = renderField();
  expect(input).toHaveValue('ACC-###');
  await user.selectOptions(select, 'OLD-###');
  expect(input).toHaveValue('OLD-###');
  expect(resource.get('text1')).toBe('OLD-###');
});

test('existing records show their matching format without renumbering on open', async () => {
  const { resource, input, select, user } = renderField('OLD-007');
  expect(select).toHaveDisplayValue('OLD-###');
  expect(resource.get('text1')).toBe('OLD-007');
  await user.selectOptions(select, 'ACC-###');
  expect(input).toHaveValue('ACC-###');
  expect(resource.get('text1')).toBe('ACC-###');
});

test('manual formats insert only the prefix and accept a typed value', async () => {
  const { resource, input, select, user } = renderField('ACC-021');
  await user.selectOptions(select, 'REF-999');
  expect(input).toHaveValue('REF-');
  expect(select).toHaveDisplayValue('REF-999');
  await user.type(input, '42');
  expect(resource.get('text1')).toBe('REF-42');
  expect(select).toHaveDisplayValue('REF-999');
});
