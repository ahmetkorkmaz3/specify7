import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';

import { resourcesText } from '../../../localization/resources';
import { requireContext } from '../../../tests/helpers';
import { xmlToSpec } from '../../Syncer/xmlUtils';
import { resolveFieldFormatter } from '..';
import { FieldFormatterParts } from '../Parts';
import { fieldFormattersSpec } from '../spec';

requireContext();

test('multiple formats generate numbers in definition order', () => {
  const xml = new DOMParser().parseFromString(
    `<formats>
      <format name="Test" system="false" class="Accession" fieldName="accessionNumber">
        <field type="numeric" size="3" inc="true"/>
        <alternative><field type="numeric" size="5"/></alternative>
      </format>
    </formats>`,
    'text/xml'
  );
  const [initial] = xmlToSpec(
    xml.documentElement,
    fieldFormattersSpec()
  ).fieldFormatters;
  let current = initial;
  function Editor(): JSX.Element {
    const state = React.useState(initial);
    current = state[0];
    return <FieldFormatterParts fieldFormatter={state} />;
  }
  render(<Editor />);
  const [first, second] = screen.getAllByRole('checkbox');
  expect(screen.queryByRole('alert')).toBeNull();
  expect(first).toBeChecked();
  expect(second).toBeEnabled();
  fireEvent.click(second);
  const formatter = resolveFieldFormatter(current, 0)!;
  expect(screen.queryByRole('alert')).toBeNull();
  expect(formatter.defaultValue).toBe('###');
  expect(formatter.sequencePlaceholders).toEqual(['###', '#####']);
  expect(formatter.format('#####')).toBe('#####');
  fireEvent.click(first);
  expect(resolveFieldFormatter(current, 0)?.defaultValue).toBe('#####');
  expect(formatter.format('123')).toBe('123');
  expect(resolveFieldFormatter(current, 0)?.format('###')).toBeUndefined();
  fireEvent.click(
    screen.getByRole('button', { name: resourcesText.addFormat() })
  );
  expect(current.alternatives).toHaveLength(2);
  fireEvent.click(
    screen.getAllByRole('button', { name: resourcesText.removeFormat() })[2]
  );
  expect(current.alternatives).toHaveLength(1);
});

test('external numeric formatters inherit CollectionObject scoping', () => {
  const xml = new DOMParser().parseFromString(
    `<formats><format name="CatalogNumberNumeric" system="true">
      <external>CatalogNumberUIFieldFormatter</external>
      <alternative><field type="constant" value="A-" size="2"/><field type="numeric" size="3"/></alternative>
      <alternative><field type="regex" value="B-[0-9]{3}" size="5"/></alternative>
    </format></formats>`,
    'text/xml'
  );
  const [formatter] = xmlToSpec(
    xml.documentElement,
    fieldFormattersSpec()
  ).fieldFormatters;
  render(<FieldFormatterParts fieldFormatter={[formatter, jest.fn()]} />);
  const boxes = screen.getAllByRole('checkbox');
  expect(boxes).toHaveLength(2);
  boxes.forEach((box) => expect(box).toBeEnabled());
});

test('backreferences in alternatives cannot be checked for overlap', () => {
  const xml = new DOMParser().parseFromString(
    '<formats><format name="CatalogNumberNumeric" system="true"><external>CatalogNumberUIFieldFormatter</external><alternative><field type="regex" value="(MNHN)-\\1-[0-9]{4}" pattern="MNHN-MNHN-0412" size="14"/></alternative></format></formats>',
    'text/xml'
  );
  const [formatter] = xmlToSpec(
    xml.documentElement,
    fieldFormattersSpec()
  ).fieldFormatters;
  render(
    <form aria-label="Editor">
      <FieldFormatterParts fieldFormatter={[formatter, jest.fn()]} />
    </form>
  );
  expect(screen.getByRole('form')).toBeInvalid();
  expect(screen.getByRole('alert')).toHaveTextContent(
    resourcesText.unverifiableFormats()
  );
});

test('overlap prevents form submission even when placeholders differ', () => {
  const xml = new DOMParser().parseFromString(
    `<formats>
      <format name="Test" system="false" class="Accession" fieldName="accessionNumber">
        <field type="numeric" size="3" inc="true"/>
        <alternative/>
        <alternative><field type="constant" value="1" size="1"/><field type="numeric" size="2" inc="true"/></alternative>
      </format>
    </formats>`,
    'text/xml'
  );
  const [formatter] = xmlToSpec(
    xml.documentElement,
    fieldFormattersSpec()
  ).fieldFormatters;
  const { rerender } = render(
    <form aria-label="Editor">
      <FieldFormatterParts fieldFormatter={[formatter, jest.fn()]} />
    </form>
  );
  expect(screen.getByRole('form')).toBeInvalid();
  expect(screen.getByRole('alert')).toHaveTextContent(
    resourcesText.overlappingFormats({ first: 1, second: 3 })
  );
  rerender(
    <form aria-label="Editor">
      <FieldFormatterParts
        fieldFormatter={[{ ...formatter, alternatives: [] }, jest.fn()]}
      />
    </form>
  );
  expect(screen.getByRole('form')).toBeValid();
  expect(screen.queryByRole('alert')).toBeNull();
});
