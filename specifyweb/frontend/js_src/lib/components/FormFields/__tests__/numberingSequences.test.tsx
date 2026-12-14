import React from 'react';

import { requireContext } from '../../../tests/helpers';
import { mount } from '../../../tests/reactUtils';
import { tables } from '../../DataModel/tables';
import { UiField } from '../Field';

requireContext();

test('choosing another sequence updates the new record placeholder', async () => {
  const resource = new tables.Accession.Resource({}, { noBusinessRules: true });
  const { getByRole, user } = mount(
    <UiField
      field={tables.Accession.strictGetLiteralField('text1')}
      id="number"
      name="text1"
      parser={{
        type: 'text',
        sequences: ['ACC-###', 'OLD-###'],
        value: 'ACC-###',
      }}
      resource={resource}
    />
  );
  expect(getByRole('textbox')).toHaveValue('ACC-###');
  await user.selectOptions(getByRole('combobox'), 'OLD-###');
  expect(getByRole('textbox')).toHaveValue('OLD-###');
  expect(resource.get('text1')).toBe('OLD-###');
});
