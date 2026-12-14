import React from 'react';

import { commonText } from '../../localization/common';
import { formsText } from '../../localization/forms';
import { schemaText } from '../../localization/schema';
import type { RA } from '../../utils/types';
import { replaceItem } from '../../utils/utils';
import { Input, Select } from '../Atoms/Form';
import type { Format, Formats } from './segments';
import {
  fixedChoices,
  join,
  resolveSegments,
  switchSegments,
} from './segments';

type Draft = {
  readonly format: Format;
  readonly values: RA<string>;
  readonly value: string;
};

export function SegmentedField({
  formats,
  value,
  id,
  name,
  required,
  maxLength,
  validationRef,
  onChange: handleChange,
  fallback,
}: {
  readonly formats: Formats;
  readonly value: string;
  readonly id: string | undefined;
  readonly name: string | undefined;
  readonly required?: boolean;
  readonly maxLength?: number;
  readonly validationRef: React.RefCallback<HTMLInputElement>;
  readonly onChange: (value: string, reportErrors?: boolean) => void;
  readonly fallback: JSX.Element;
}): JSX.Element {
  // Keep partial edits local to their layout until the full value matches again.
  const [draft, setDraft] = React.useState<Draft>();
  const resolved = resolveSegments(formats, value);
  const pending =
    draft?.value === value && formats.includes(draft.format)
      ? draft
      : undefined;
  if (!resolved && !pending && value !== '') return fallback;
  // A partial edit can already match a shorter layout.
  const active =
    pending && pending.values.length !== resolved?.values.length
      ? pending
      : resolved;
  const { format, values } = active ?? {
    format: formats[0],
    values: formats[0].slots.map(() => ''),
  };
  const compatible = formats.filter(
    (other) =>
      other.literals.length === format.literals.length &&
      other.literals.every((part, index) => part === format.literals[index])
  );
  const sequences = compatible.filter((other) => other.automatic);
  const commit = (
    { format, values }: Omit<Draft, 'value'>,
    clear = false
  ): void => {
    const next =
      clear && values.every((text) => text === '') ? '' : join(format, values);
    setDraft({ format, values, value: next });
    handleChange(next, false);
  };
  const requestNumber = (sequence: Format): void =>
    commit({
      format: sequence,
      values: sequence.slots.map((part, index) =>
        part.canAutonumber() ? part.defaultValue : values[index]
      ),
    });
  const fixedStyle =
    'bg-gray-100 dark:bg-neutral-700 text-gray-700 dark:text-gray-100';
  const control = '!rounded-none !shadow-none !ring-0 focus:!ring-2 focus:z-10';
  return (
    <div
      className="segmented-field flex min-w-0 flex-wrap items-stretch overflow-hidden rounded border border-gray-400 bg-[color:var(--field-background)] shadow-sm focus-within:border-brand-400 dark:border-neutral-600"
      role="group"
      aria-label={schemaText.fieldFormat()}
      onPaste={(event) => {
        const pasted = event.clipboardData.getData('text/plain').trim();
        const match = resolveSegments(formats, pasted);
        if (match !== undefined && pasted.length <= (maxLength ?? Infinity)) {
          event.preventDefault();
          commit(match);
        }
      }}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        // Existing records do not receive new-record defaults on load.
        if (required && value === '' && sequences.length === 1)
          requestNumber(sequences[0]);
        else handleChange(value);
      }}
    >
      {name !== undefined && <input type="hidden" name={name} value={value} />}
      {format.literals.map((_, index) => {
        const slot = format.slots[index];
        const masked =
          format.automatic &&
          slot?.type === 'numeric' &&
          slot.canAutonumber() &&
          values[index] === slot.placeholder;
        const options =
          slot === undefined
            ? []
            : compatible.map((other) => other.slots[index]);
        const numeric = options.every(
          (part) =>
            part.type === 'numeric' ||
            part.type === 'year' ||
            (part.type === 'regex' &&
              /^(?:\\d|\[0-9\])(?:[+*?]|\{\d+,?\d*\})?$/u.test(part.regex))
        );
        const limit = options.some((part) => part.type === 'regex')
          ? Infinity
          : Math.max(...options.map((part) => part.size));
        const available =
          (maxLength ?? Infinity) -
          join(format, values).length +
          (values[index]?.length ?? 0);
        const size = Math.min(limit, Math.max(0, available));
        return (
          <React.Fragment key={index}>
            {fixedChoices(formats, format, index).map(
              ({ text, choices }, token) =>
                choices.size > 1 ? (
                  <Select
                    key={token}
                    aria-label={`${schemaText.fieldFormat()} ${index + 1}.${token + 1}`}
                    className={`${control} ${fixedStyle} !w-auto max-w-full !border-r !border-gray-300 dark:!border-neutral-600 font-medium`}
                    value={text}
                    onValueChange={(next) =>
                      commit(switchSegments(choices.get(next)!, values))
                    }
                  >
                    {Array.from(choices.keys(), (key) => (
                      <option key={key} value={key}>
                        {key || commonText.none()}
                      </option>
                    ))}
                  </Select>
                ) : text === '' ? null : (
                  <span
                    key={token}
                    className={`${fixedStyle} inline-flex items-center px-1`}
                  >
                    {text}
                  </span>
                )
            )}
            {slot !== undefined && (
              <Input.Text
                id={index === 0 ? id : undefined}
                forwardRef={index === 0 ? validationRef : undefined}
                aria-label={
                  index === 0
                    ? undefined
                    : `${schemaText.fieldFormat()} ${index + 1}`
                }
                className={`${control} min-w-0 flex-1 px-2 tabular-nums`}
                style={{
                  flexBasis: `${Math.min(12, Math.max(slot.size, 3))}ch`,
                }}
                required={required && index === 0 && !masked}
                inputMode={numeric ? 'numeric' : undefined}
                maxLength={Number.isFinite(size) ? size : undefined}
                placeholder={slot.regexPlaceholder ?? slot.defaultValue}
                value={masked ? '' : values[index]}
                onValueChange={(text) => {
                  if (!options.some((part) => part.acceptsPartial(text)))
                    return;
                  // Keep the sequence token in the saved value only. Clearing
                  // a manual alternative can restore its shared auto-number.
                  const sequence = format.automatic ? format : sequences[0];
                  const part = sequence?.slots[index];
                  if (
                    text === '' &&
                    part?.type === 'numeric' &&
                    part.canAutonumber()
                  ) {
                    commit({
                      format: sequence,
                      values: replaceItem(values, index, part.placeholder),
                    });
                    return;
                  }
                  commit(
                    { format, values: replaceItem(values, index, text) },
                    true
                  );
                }}
              />
            )}
          </React.Fragment>
        );
      })}
      {sequences.length > 1 ? (
        <Select
          className={`${control} ${fixedStyle} !w-auto max-w-full`}
          aria-label={formsText.autoNumber()}
          value=""
          onValueChange={(index) => requestNumber(sequences[Number(index)])}
        >
          <option disabled value="">
            {formsText.autoNumber()}
          </option>
          {sequences.map((sequence, index) => (
            <option key={index} value={String(index)}>
              {sequence.label}
            </option>
          ))}
        </Select>
      ) : null}
    </div>
  );
}
