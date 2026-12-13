import React from 'react';

import { commonText } from '../../localization/common';
import { resourcesText } from '../../localization/resources';
import type { GetSet } from '../../utils/types';
import { localized } from '../../utils/types';
import { ErrorMessage, H3 } from '../Atoms';
import { Button } from '../Atoms/Button';
import { className } from '../Atoms/className';
import { Input, Label } from '../Atoms/Form';
import { ReadOnlyContext } from '../Core/Contexts';
import { resolveFieldFormatter } from '.';
import type { FieldFormatter, ToleranceRule } from './spec';
import { compileTolerancePattern } from './tolerance';

const emptyRule: ToleranceRule = {
  name: localized(''),
  pattern: localized(''),
  example: undefined,
};

export function ToleranceRules({
  item: [formatter, setFormatter],
}: {
  readonly item: GetSet<FieldFormatter>;
}): JSX.Element {
  const isReadOnly = React.useContext(ReadOnlyContext);
  const [editing, setEditing] = React.useState<{
    readonly index: number;
    readonly rule: ToleranceRule;
  }>();
  const { toleranceRules } = formatter;
  const resolved = React.useMemo(
    () => resolveFieldFormatter(formatter, 0),
    [formatter]
  );
  const draft = editing?.rule;
  const draftName = draft?.name.trim() ?? '';
  const pattern = compileTolerancePattern(draft?.pattern);
  const example = draft?.example ?? '';
  const isDuplicate = toleranceRules.some(
    (rule, index) =>
      index !== editing?.index &&
      rule.name.trim().toLowerCase() === draftName.toLowerCase()
  );
  const badExample = example !== '' && pattern?.test(example) === false;
  const overlapsPrimary =
    example !== '' && resolved?.parse(example) !== undefined;

  return (
    <section className="flex flex-col gap-2 rounded border p-3">
      <H3>{resourcesText.toleratedFormats()}</H3>
      <p>{resourcesText.toleranceRuleDescription()}</p>
      {toleranceRules.length > 0 && (
        <ul className="flex flex-col gap-2">
          {toleranceRules.map((rule, index) => (
            <li
              className="flex flex-wrap items-center gap-2 rounded bg-gray-100 p-2 dark:bg-neutral-800"
              // Names can repeat in XML edited outside this form.
              key={index}
            >
              <strong>{rule.name}</strong>
              <code className="min-w-0 flex-1 break-all">{rule.pattern}</code>
              {rule.example}
              {isReadOnly || (
                <>
                  <Button.Icon
                    icon="pencil"
                    title={commonText.edit()}
                    onClick={(): void => setEditing({ index, rule })}
                  />
                  <Button.Icon
                    className={className.dangerButton}
                    icon="trash"
                    title={commonText.remove()}
                    onClick={(): void => {
                      setEditing(undefined);
                      setFormatter({
                        ...formatter,
                        toleranceRules: toleranceRules.filter(
                          (_, ruleIndex) => ruleIndex !== index
                        ),
                      });
                    }}
                  />
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {isReadOnly ? undefined : editing === undefined ? (
        <Button.Small
          className="self-start"
          onClick={(): void =>
            setEditing({ index: toleranceRules.length, rule: emptyRule })
          }
        >
          {resourcesText.addToleranceRule()}
        </Button.Small>
      ) : (
        <div className="flex flex-col gap-2 rounded border p-2">
          <Label.Block>
            {resourcesText.name()}
            <Input.Text
              value={editing.rule.name}
              onValueChange={(name): void =>
                setEditing({ ...editing, rule: { ...editing.rule, name } })
              }
            />
          </Label.Block>
          <Label.Block>
            {resourcesText.regex()}
            <Input.Text
              value={editing.rule.pattern}
              onValueChange={(pattern): void =>
                setEditing({ ...editing, rule: { ...editing.rule, pattern } })
              }
            />
          </Label.Block>
          <Label.Block>
            {resourcesText.toleranceRuleExample()}
            <Input.Text
              value={example}
              onValueChange={(example): void =>
                setEditing({
                  ...editing,
                  rule: {
                    ...editing.rule,
                    example: example === '' ? undefined : example,
                  },
                })
              }
            />
          </Label.Block>
          {isDuplicate && (
            <ErrorMessage>
              {resourcesText.duplicateToleranceRule()}
            </ErrorMessage>
          )}
          {editing.rule.pattern !== '' && pattern === undefined && (
            <ErrorMessage>{resourcesText.invalidToleranceRegex()}</ErrorMessage>
          )}
          {badExample && (
            <ErrorMessage>
              {resourcesText.invalidToleranceExample()}
            </ErrorMessage>
          )}
          {overlapsPrimary && (
            <p>{resourcesText.toleranceExampleMatchesPrimary()}</p>
          )}
          <div className="flex gap-2">
            <Button.Save
              disabled={
                draftName === '' ||
                isDuplicate ||
                pattern === undefined ||
                badExample
              }
              onClick={(): void => {
                const rule = { ...editing.rule, name: localized(draftName) };
                setFormatter({
                  ...formatter,
                  toleranceRules:
                    editing.index === toleranceRules.length
                      ? [...toleranceRules, rule]
                      : toleranceRules.map((existing, index) =>
                          index === editing.index ? rule : existing
                        ),
                });
                setEditing(undefined);
              }}
            >
              {resourcesText.saveToleranceRule()}
            </Button.Save>
            <Button.Secondary onClick={(): void => setEditing(undefined)}>
              {commonText.cancel()}
            </Button.Secondary>
          </div>
        </div>
      )}
    </section>
  );
}
