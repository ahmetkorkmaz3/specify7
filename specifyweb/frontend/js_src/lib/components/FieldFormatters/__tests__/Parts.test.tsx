import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';

import { resourcesText } from '../../../localization/resources';
import { requireContext } from '../../../tests/helpers';
import { xmlToSpec } from '../../Syncer/xmlUtils';
import { resolveFieldFormatter } from '..';
import { FieldFormatterParts } from '../Parts';
import { fieldFormattersSpec } from '../spec';

requireContext();

test('only one format generates numbers and other formats remain editable', () => {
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
  expect(second).toBeDisabled();
  fireEvent.click(first);
  expect(second).toBeEnabled();
  fireEvent.click(second);
  const formatter = resolveFieldFormatter(current, 0)!;
  expect(formatter.defaultValue).toBe('#####');
  expect(formatter.format('123')).toBe('123');
  expect(formatter.format('###')).toBeUndefined();
  fireEvent.click(
    screen.getByRole('button', { name: resourcesText.addFormat() })
  );
  expect(current.alternatives).toHaveLength(2);
  fireEvent.click(
    screen.getAllByRole('button', { name: resourcesText.removeFormat() })[2]
  );
  expect(current.alternatives).toHaveLength(1);
});
