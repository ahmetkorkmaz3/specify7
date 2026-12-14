import { fireEvent, screen } from '@testing-library/react';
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

function renderField(existing?: string, required = false) {
  const resource = new tables.Accession.Resource(
    existing === undefined ? {} : { id: 1, text1: existing },
    { noBusinessRules: true }
  );
  const xml = new DOMParser().parseFromString(
    `<formats><format name="Test" system="false" class="Accession" fieldName="text1">
      <field type="constant" size="9" value="DEMO-TOL-"/>
      <field type="numeric" size="4" inc="true"/>
      <alternative><field type="constant" size="9" value="DEMO-OLD-"/><field type="numeric" size="3" inc="true"/></alternative>
      <alternative><field type="constant" size="4" value="REF-"/><field type="regex" size="3" value="[0-9]{1,3}" pattern="999"/></alternative>
      <alternative><field type="constant" size="9" value="DEMO-TOL-"/><field type="regex" size="3" value="[0-9]{1,3}" pattern="999"/></alternative>
      <alternative><field type="constant" size="3" value="YR-"/><field type="year" size="4" value="YEAR"/><field type="separator" size="1" value="/"/><field type="numeric" size="3" inc="true"/></alternative>
      <alternative><field type="constant" size="3" value="AB-"/><field type="numeric" size="3"/></alternative>
      <alternative><field type="constant" size="3" value="AB-"/><field type="numeric" size="3"/><field type="alpha" size="2" value="AA"/></alternative>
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
  const { user } = mount(
    <UiField
      field={field}
      id="number"
      name="text1"
      parser={{ ...parser, required }}
      resource={resource}
    />
  );
  return { resource, user };
}

test('new records can change sequence and enter a manual value', async () => {
  const { resource, user } = renderField();
  const [prefix, series] = screen.getAllByRole('combobox');
  const input = screen.getByRole('textbox');
  expect(input).toHaveValue('####');
  expect(series).toHaveDisplayValue('TOL-');
  await user.selectOptions(series, 'OLD-');
  expect(input).toHaveValue('###');
  expect(resource.get('text1')).toBe('DEMO-OLD-###');
  await user.selectOptions(prefix, 'REF-');
  expect(screen.getAllByRole('combobox')).toHaveLength(1);
  expect(input).toHaveValue('');
  await user.type(input, '42');
  expect(resource.get('text1')).toBe('REF-42');
});

test('switching compatible prefixes preserves leading zeros and allows explicit renumbering', async () => {
  const { resource, user } = renderField('DEMO-OLD-007');
  const [prefix, series] = screen.getAllByRole('combobox');
  expect(prefix).toHaveDisplayValue('DEMO-');
  expect(series).toHaveDisplayValue('OLD-');
  expect(screen.getByRole('textbox')).toHaveValue('007');
  expect(resource.get('text1')).toBe('DEMO-OLD-007');
  await user.selectOptions(series, 'TOL-');
  expect(resource.get('text1')).toBe('DEMO-TOL-007');
  await user.click(screen.getByRole('button'));
  expect(resource.get('text1')).toBe('DEMO-TOL-####');
});

test('same-prefix numeric and regex variants resolve as the user types', async () => {
  const { resource, user } = renderField('DEMO-TOL-800');
  const input = screen.getByRole('textbox');
  expect(input).toHaveValue('800');
  await user.clear(input);
  await user.type(input, '0800');
  expect(resource.get('text1')).toBe('DEMO-TOL-0800');
  await user.type(input, '{backspace}');
  expect(resource.get('text1')).toBe('DEMO-TOL-080');
});

test('pasting complete values changes layout and keeps separators fixed', async () => {
  const { resource, user } = renderField('DEMO-TOL-800');
  const input = screen.getByRole('textbox');
  await user.click(input);
  await user.paste('YR-2026/012');
  expect(resource.get('text1')).toBe('YR-2026/012');
  expect(screen.getByText('/')).toBeInTheDocument();
  const [year, number] = screen.getAllByRole('textbox');
  expect(year).toHaveValue('2026');
  expect(number).toHaveValue('012');
  fireEvent.change(number, { target: { value: 'BAD' } });
  expect(number).toHaveValue('012');
  fireEvent.change(number, { target: { value: '009' } });
  expect(resource.get('text1')).toBe('YR-2026/009');
});

test('unrecognized legacy values stay editable as a whole', () => {
  const { resource } = renderField('legacy');
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(screen.getByRole('textbox')).toHaveValue('legacy');
  expect(resource.get('text1')).toBe('legacy');
});

test('a full pasted identifier switches prefixes without appending the old prefix', async () => {
  const { resource, user } = renderField('DEMO-OLD-123');
  const input = screen.getByRole('textbox');
  await user.click(input);
  await user.paste('DEMO-TOL-0022');
  expect(input).toHaveValue('0022');
  expect(screen.getAllByRole('combobox')[1]).toHaveDisplayValue('TOL-');
  expect(resource.get('text1')).toBe('DEMO-TOL-0022');
});

test('manual regex entries validate against the complete field', async () => {
  const { user } = renderField('REF-123');
  const input = screen.getByRole('textbox');
  await user.type(input, '4');
  await user.tab();
  expect(input).toBeInvalid();
  await user.type(input, '{backspace}');
  await user.tab();
  expect(input).toBeValid();
});

test('a required number stays valid when populated through the auto-number action', async () => {
  const { user, resource } = renderField('DEMO-TOL-800', true);
  const input = screen.getByRole('textbox');
  await user.clear(input);
  expect(input).toBeInvalid();
  await user.click(screen.getByRole('button'));
  expect(input).toHaveValue('####');
  expect(input).toBeValid();
  expect(resource.get('text1')).toBe('DEMO-TOL-####');
});

test('a format with an adjacent extra part remains selectable while incomplete', async () => {
  const { resource, user } = renderField('AB-012');
  const layout = screen.getAllByRole('combobox')[1];
  await user.selectOptions(layout, 'AB-###AA');
  const [number, letters] = screen.getAllByRole('textbox');
  expect(number).toHaveValue('012');
  await user.type(letters, 'XY');
  expect(resource.get('text1')).toBe('AB-012XY');
  await user.selectOptions(layout, 'AB-###');
  expect(resource.get('text1')).toBe('AB-012');
});
