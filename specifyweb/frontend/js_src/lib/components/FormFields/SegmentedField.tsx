import React from 'react';

import { formsText } from '../../localization/forms';
import { schemaText } from '../../localization/schema';
import type { RA } from '../../utils/types';
import { replaceItem } from '../../utils/utils';
import { Input, Select } from '../Atoms/Form';
import { userPreferences } from '../Preferences/userPreferences';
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
  readonly preview?: { readonly index: number; readonly zeros: string };
};

function sameLayout(left: Format, right: Format | undefined): boolean {
  return (
    left.literals.length === right?.literals.length &&
    left.literals.every((part, index) => part === right.literals[index])
  );
}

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
  const [textMode, setTextMode] = React.useState(false);
  const [richFormatting] = userPreferences.use(
    'form',
    'ui',
    'richFieldFormatting'
  );
  if (!richFormatting) return fallback;
  if (textMode)
    return (
      <Input.Text
        id={id}
        name={name}
        forwardRef={validationRef}
        autoFocus
        required={required}
        maxLength={maxLength}
        value={value}
        onFocus={(event) => event.currentTarget.select()}
        onValueChange={(text) => handleChange(text, false)}
        onBlur={(event) => {
          const text = event.currentTarget.value;
          handleChange(text);
          // Keep the touched input and its custom validity until it can be segmented.
          if (text === '' || resolveSegments(formats, text)) setTextMode(false);
        }}
      />
    );

  const resolved = resolveSegments(formats, value);
  const pending =
    draft?.value === value && formats.includes(draft.format)
      ? draft
      : undefined;
  if (!resolved && !pending && value !== '') return fallback;
  // A partial edit can match a different prefix before padding is complete.
  const active =
    pending && !sameLayout(pending.format, resolved?.format)
      ? pending
      : resolved;
  const { format, values } = active ?? {
    format: formats[0],
    values: formats[0].slots.map(() => ''),
  };
  const compatible = formats.filter((other) => sameLayout(other, format));
  // An editable prefix has no fixed token to show in an inline selector.
  const pickLayout =
    compatible.length !== formats.length &&
    formats.some(({ literals }) => literals[0] === '');
  const inlineFormats = pickLayout ? [format] : formats;
  const sequences = compatible.filter((other) => other.automatic);
  const commit = (
    { format, values, preview }: Omit<Draft, 'value'>,
    clear = false
  ): void => {
    const next =
      clear && values.length > 0 && values.every((text) => text === '')
        ? ''
        : join(format, values);
    setDraft({ format, values, preview, value: next });
    handleChange(next, false);
  };
  const edit = (index: number, text: string): void => {
    const sequence = format.automatic ? format : sequences[0];
    const part = sequence?.slots[index];
    if (
      text === '' &&
      (part?.type === 'numeric' || part?.type === 'regex') &&
      part.canAutonumber()
    )
      return commit({
        format: sequence,
        values: replaceItem(values, index, part.placeholder),
      });

    const updated = replaceItem(values, index, text);
    // An exact match (including a shorter alternative) wins over padding.
    // Store the complete number immediately for validation and keyboard saves.
    if (/^[0-9]+$/u.test(text)) {
      const exact = resolveSegments(compatible, join(format, updated));
      // The built-in numeric formatter accepts short input and canonicalizes
      // it to nine digits. Its exact matches still need a padding preview.
      if (exact && exact.format.slots[index]?.canonicalize(text) === text)
        return commit({ format, values: updated }, true);
      for (const candidate of compatible) {
        const part = candidate.slots[index];
        if (part.type !== 'numeric' || text.length >= part.size) continue;
        const zeros = '0'.repeat(part.size - text.length);
        const padded = replaceItem(updated, index, zeros + text);
        const full = join(candidate, padded);
        // A unique layout can pad this part before later parts are filled.
        if (
          full.length > (maxLength ?? Infinity) ||
          (compatible.length > 1 && !candidate.split(full))
        )
          continue;
        return commit({
          format: candidate,
          values: padded,
          preview: { index, zeros },
        });
      }
    }
    commit({ format, values: updated }, true);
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
      className={`segmented-field ${pickLayout ? 'layout-picker' : 'flex-wrap min-w-0'} flex items-stretch overflow-hidden rounded border border-gray-400 bg-[color:var(--field-background)] shadow-sm focus-within:border-brand-400 dark:border-neutral-600`}
      // Size the current template, including the picker and each input's padding.
      style={
        pickLayout
          ? {
              width: `calc(${Math.min(24, format.label.length)}ch + ${1.5 + format.slots.length}rem)`,
            }
          : undefined
      }
      role="group"
      aria-label={schemaText.fieldFormat()}
      onDoubleClick={() => setTextMode(true)}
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
        const zeros =
          pending?.preview?.index === index ? pending.preview.zeros : '';
        const masked =
          format.automatic &&
          (slot?.type === 'numeric' || slot?.type === 'regex') &&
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
            {fixedChoices(inlineFormats, format, index).map(
              ({ text, choices }, token) =>
                choices.size > 1 ? (
                  <Select
                    key={token}
                    aria-label={`${schemaText.fieldFormat()} ${index + 1}.${token + 1}`}
                    className={`${control} ${fixedStyle} !w-auto max-w-full !border-r !border-gray-300 dark:!border-neutral-600 font-medium`}
                    value={text}
                    onValueChange={(next) =>
                      commit(switchSegments(choices.get(next)!, values), true)
                    }
                  >
                    {Array.from(choices.keys(), (key) => (
                      <option key={key} value={key}>
                        {key || choices.get(key)![0].label}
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
              <span
                className="relative flex min-w-0 flex-1 tabular-nums"
                style={{
                  flexBasis: pickLayout
                    ? `calc(${slot.size}ch + 1rem)`
                    : `${Math.min(12, Math.max(slot.size, 3))}ch`,
                }}
              >
                {zeros !== '' && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 left-0 z-20 flex items-center px-2 text-gray-400"
                  >
                    {zeros}
                  </span>
                )}
                <Input.Text
                  id={index === 0 ? id : undefined}
                  forwardRef={index === 0 ? validationRef : undefined}
                  aria-label={
                    index === 0
                      ? undefined
                      : `${schemaText.fieldFormat()} ${index + 1}`
                  }
                  className={`${control} min-w-0 px-2 tabular-nums`}
                  style={{ textIndent: `${zeros.length}ch` }}
                  onBlur={() => {
                    if (pending?.preview?.index === index)
                      setDraft({ ...pending, preview: undefined });
                  }}
                  required={required && index === 0 && !masked}
                  inputMode={numeric ? 'numeric' : undefined}
                  maxLength={Number.isFinite(size) ? size : undefined}
                  placeholder={slot.regexPlaceholder ?? slot.defaultValue}
                  value={masked ? '' : values[index].slice(zeros.length)}
                  onValueChange={(text) => {
                    if (!options.some((part) => part.acceptsPartial(text)))
                      return;
                    edit(index, text);
                  }}
                />
              </span>
            )}
          </React.Fragment>
        );
      })}
      {pickLayout ? (
        <Select
          className={`${control} ${fixedStyle} !w-6 shrink-0 !border-l !border-gray-300 dark:!border-neutral-600 !bg-center`}
          aria-label={schemaText.fieldFormat()}
          title={format.label}
          value={String(formats.indexOf(format))}
          onValueChange={(next) =>
            commit(switchSegments([formats[Number(next)]], values), true)
          }
        >
          {formats.map((other, index) => (
            <option key={index} value={String(index)}>
              {other.label}
            </option>
          ))}
        </Select>
      ) : sequences.length > 1 ? (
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
