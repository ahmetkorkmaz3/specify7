import React from 'react';
import type { LocalizedString } from 'typesafe-i18n';

import { useTriggerState } from '../../hooks/useTriggerState';
import { commonText } from '../../localization/common';
import { formsText } from '../../localization/forms';
import { resourcesText } from '../../localization/resources';
import type { GetSet } from '../../utils/types';
import { localized } from '../../utils/types';
import { removeItem, replaceItem } from '../../utils/utils';
import { Button } from '../Atoms/Button';
import { className } from '../Atoms/className';
import { Input, Label, Select } from '../Atoms/Form';
import { icons } from '../Atoms/Icons';
import { ReadOnlyContext } from '../Core/Contexts';
import type { SpecifyTable } from '../DataModel/specifyTable';
import { fieldFormatterLocalization } from '.';
import type { FieldFormatter, FieldFormatterPart } from './spec';
import {
  fieldFormatterTypesWithForcedSize,
  normalizeFieldFormatterPart,
} from './spec';

const emptyPart: FieldFormatterPart = {
  type: 'constant',
  size: 1,
  placeholder: localized(''),
  regexPlaceholder: undefined,
  byYear: false,
  autoIncrement: false,
};

export function FieldFormatterParts({
  fieldFormatter: [fieldFormatter, setFieldFormatter],
}: {
  readonly fieldFormatter: GetSet<FieldFormatter>;
}): JSX.Element {
  const isReadOnly = React.useContext(ReadOnlyContext);

  const { parts, alternatives, external, table } = fieldFormatter;
  const formats: FieldFormatter['alternatives'] = [{ parts }, ...alternatives];
  const automatic = (format: (typeof formats)[number]): boolean =>
    format.parts.some((part) => part.autoIncrement || part.byYear);
  const update = (next: typeof formats): void => {
    // The format that generates numbers occupies the original XML field list.
    const index = next.findIndex(automatic);
    const ordered =
      index > 0 ? [next[index], ...removeItem(next, index)] : next;
    setFieldFormatter({
      ...fieldFormatter,
      parts: ordered[0].parts,
      alternatives: ordered.slice(1),
    });
  };
  return (
    <>
      {formats.map((format, index) => (
        <div
          className="flex flex-col gap-2 border-t pt-2 first:border-0"
          key={index}
        >
          {index === 0 && external !== undefined ? (
            <strong>{formsText.catalogNumberNumericFormatter()}</strong>
          ) : (
            <FormatParts
              table={table}
              allowAutoNumber={
                external === undefined &&
                (index === 0 || !automatic(formats[0]))
              }
              value={[
                format.parts,
                (parts) =>
                  update(
                    parts.length === 0 && formats.length > 1
                      ? removeItem(formats, index)
                      : replaceItem(formats, index, { ...format, parts })
                  ),
              ]}
            />
          )}
          {!isReadOnly &&
            formats.length > 1 &&
            (index !== 0 || external === undefined) && (
              <Button.Small
                className="self-start"
                onClick={() => update(removeItem(formats, index))}
              >
                {resourcesText.removeFormat()}
              </Button.Small>
            )}
        </div>
      ))}
      {!isReadOnly && (
        <Button.Secondary
          className="self-start"
          disabled={formats.some(
            (format, index) =>
              (index > 0 || external === undefined) && format.parts.length === 0
          )}
          onClick={() => update([...formats, { parts: [emptyPart] }])}
        >
          {resourcesText.addFormat()}
        </Button.Secondary>
      )}
    </>
  );
}

function FormatParts({
  value: [parts, setParts],
  table,
  allowAutoNumber,
}: {
  readonly value: GetSet<FieldFormatter['parts']>;
  readonly table: SpecifyTable | undefined;
  readonly allowAutoNumber: boolean;
}): JSX.Element {
  const isReadOnly = React.useContext(ReadOnlyContext);
  return (
    <>
      {parts.length === 0 ? undefined : (
        <table
          className={`
            grid-table
            grid-cols-[auto_4rem_auto_auto_min-content]
            gap-2 [&_td]:!items-stretch
          `}
        >
          <thead>
            <tr>
              <th>{resourcesText.type()}</th>
              <th>{commonText.size()}</th>
              <th>{resourcesText.value()}</th>
              <th />
              <th />
            </tr>
          </thead>
          <tbody>
            {parts.map((part, index) => (
              <Part
                key={index}
                part={[
                  part,
                  (part): void => setParts(replaceItem(parts, index, part)),
                ]}
                table={table}
                allowAutoNumber={allowAutoNumber}
                onRemove={(): void => setParts(removeItem(parts, index))}
              />
            ))}
          </tbody>
        </table>
      )}
      {isReadOnly ? undefined : (
        <div className="flex gap-2 pt-2">
          <Button.Secondary
            onClick={(): void => setParts([...parts, emptyPart])}
          >
            {resourcesText.addField()}
          </Button.Secondary>
        </div>
      )}
    </>
  );
}

function Part({
  part: [part, handleChange],
  allowAutoNumber,
  onRemove: handleRemove,
  table,
}: {
  readonly part: GetSet<FieldFormatterPart>;
  readonly allowAutoNumber: boolean;
  readonly onRemove: () => void;
  readonly table: SpecifyTable | undefined;
}): JSX.Element {
  const isReadOnly = React.useContext(ReadOnlyContext);

  const enforcePlaceholderSize = fieldFormatterTypesWithForcedSize.has(
    part.type as 'constant'
  );

  return (
    <tr>
      <td>
        <Select
          aria-label={resourcesText.type()}
          disabled={isReadOnly}
          value={part.type ?? 'constant'}
          onValueChange={(newType): void =>
            handleChange(
              normalizeFieldFormatterPart({
                ...part,
                autoIncrement: false,
                byYear: false,
                type: newType as keyof typeof fieldFormatterLocalization,
              })
            )
          }
        >
          {Object.entries(fieldFormatterLocalization).map(([type, label]) => (
            <option key={type} value={type}>
              {label}
            </option>
          ))}
        </Select>
      </td>
      <td>
        <Input.Integer
          aria-label={commonText.size()}
          disabled={enforcePlaceholderSize}
          isReadOnly={isReadOnly}
          max={maxSize}
          min={1}
          required
          value={part.size}
          onValueChange={(size): void =>
            handleChange(
              normalizeFieldFormatterPart({
                ...part,
                size,
              })
            )
          }
        />
      </td>
      <td>
        {part.type === 'regex' ? (
          // For regex parts, the value field stores the actual regex pattern.
          <RegexField
            ariaLabel={resourcesText.value()}
            placeholder={resourcesText.value()}
            value={part.placeholder}
            onChange={(placeholder): void =>
              handleChange(
                normalizeFieldFormatterPart({
                  ...part,
                  placeholder,
                })
              )
            }
          />
        ) : (
          <Input.Text
            aria-label={resourcesText.value()}
            disabled={part.type === 'year' || part.type === 'numeric'}
            isReadOnly={isReadOnly}
            required
            value={part.placeholder}
            onValueChange={(placeholder): void =>
              handleChange(
                normalizeFieldFormatterPart({
                  ...part,
                  placeholder,
                })
              )
            }
          />
        )}
      </td>
      <td>
        {part.type === 'numeric' ? (
          <Label.Inline>
            <Input.Checkbox
              checked={part.autoIncrement}
              disabled={
                !allowAutoNumber ||
                table?.getScopingRelationship() === undefined
              }
              isReadOnly={isReadOnly}
              onValueChange={(autoIncrement): void =>
                handleChange({
                  ...part,
                  autoIncrement,
                })
              }
            />
            {formsText.autoNumber()}
          </Label.Inline>
        ) : part.type === 'year' ? (
          <Label.Inline>
            <Input.Checkbox
              checked={part.byYear}
              disabled={!allowAutoNumber}
              isReadOnly={isReadOnly}
              onValueChange={(byYear): void =>
                handleChange({
                  ...part,
                  byYear,
                })
              }
            />
            {formsText.autoNumberByYear()}
          </Label.Inline>
        ) : part.type === 'regex' ? (
          <Input.Text
            aria-label={resourcesText.pattern()}
            isReadOnly={isReadOnly}
            placeholder={resourcesText.pattern()}
            required
            value={part.regexPlaceholder ?? ''}
            onValueChange={(regexPlaceholder): void =>
              handleChange({
                ...part,
                regexPlaceholder,
              })
            }
          />
        ) : undefined}
      </td>
      <td>
        {isReadOnly ? undefined : (
          <Button.Small
            aria-label={commonText.remove()}
            title={commonText.remove()}
            variant={className.dangerButton}
            onClick={handleRemove}
          >
            {icons.trash}
          </Button.Small>
        )}
      </td>
    </tr>
  );
}

const maxSize = 99;

function RegexField({
  ariaLabel,
  placeholder,
  value,
  onChange: handleChange,
}: {
  readonly ariaLabel: LocalizedString;
  readonly placeholder: LocalizedString;
  readonly value: LocalizedString;
  readonly onChange: (newValue: LocalizedString) => void;
}): JSX.Element {
  const isReadOnly = React.useContext(ReadOnlyContext);
  const [pendingValue, setPendingValue] = useTriggerState(value);
  return (
    <Input.Text
      aria-label={ariaLabel}
      isReadOnly={isReadOnly}
      placeholder={placeholder}
      required
      value={pendingValue}
      onBlur={({ target }): void => {
        try {
          // Regex may be coming from the user, thus disable strict mode
          // eslint-disable-next-line require-unicode-regexp
          void new RegExp(target.value);
          handleChange(target.value as LocalizedString);
          target.setCustomValidity('');
        } catch (error: unknown) {
          target.setCustomValidity(String(error));
          target.reportValidity();
        }
      }}
      onValueChange={setPendingValue}
    />
  );
}
