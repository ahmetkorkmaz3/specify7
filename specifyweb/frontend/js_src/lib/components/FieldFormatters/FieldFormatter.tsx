import React from 'react';

import { commonText } from '../../localization/common';
import { resourcesText } from '../../localization/resources';
import { schemaText } from '../../localization/schema';
import { ajax } from '../../utils/ajax';
import {
  fieldFormatterToParser,
  getValidationAttributes,
} from '../../utils/parser/definitions';
import type { GetSet, RA } from '../../utils/types';
import { ErrorMessage, H3 } from '../Atoms';
import { Button } from '../Atoms/Button';
import { className } from '../Atoms/className';
import { Input, Label } from '../Atoms/Form';
import type { AnySchema } from '../DataModel/helperTypes';
import type { SpecifyResource } from '../DataModel/legacyTypes';
import { parseJavaClassName } from '../DataModel/resource';
import type { LiteralField, Relationship } from '../DataModel/specifyField';
import { genericTables } from '../DataModel/tables';
import { softError } from '../Errors/assert';
import { ResourceMapping } from '../Formatters/Components';
import { ResourcePreview } from '../Formatters/Preview';
import { hasTablePermission } from '../Permissions/helpers';
import type { MappingLineData } from '../WbPlanView/navigator';
import type { UiFormatter } from '.';
import { resolveFieldFormatter } from '.';
import { FieldFormatterParts } from './Parts';
import type { FieldFormatter } from './spec';
import { ToleranceRules } from './ToleranceRules';

export function FieldFormatterElement({
  item,
}: {
  readonly item: GetSet<FieldFormatter>;
}): JSX.Element {
  const [fieldFormatter] = item;
  const isCatalogNumber =
    fieldFormatter.table?.name === 'CollectionObject' &&
    fieldFormatter.field?.name === 'catalogNumber';
  return (
    <>
      <FieldPicker fieldFormatter={item} />
      {fieldFormatter.external === undefined &&
      typeof fieldFormatter.table === 'object' ? (
        <>
          {isCatalogNumber && <H3>{resourcesText.primaryFormat()}</H3>}
          <FieldFormatterParts fieldFormatter={item} />
        </>
      ) : (
        <ErrorMessage>{resourcesText.editorNotAvailable()}</ErrorMessage>
      )}
      {isCatalogNumber &&
        (fieldFormatter.external === undefined ||
          parseJavaClassName(fieldFormatter.external) ===
            'CatalogNumberUIFieldFormatter') && <ToleranceRules item={item} />}
      <FieldFormatterPreview fieldFormatter={fieldFormatter} />
    </>
  );
}

function FieldPicker({
  fieldFormatter: [fieldFormatter, setFieldFormatter],
}: {
  readonly fieldFormatter: GetSet<FieldFormatter>;
}): JSX.Element | null {
  const openIndex = React.useState<number | undefined>(undefined);
  const mapping = React.useMemo(
    () => (fieldFormatter.field === undefined ? [] : [fieldFormatter.field]),
    [fieldFormatter.field]
  );
  return fieldFormatter.table === undefined ? null : (
    <div className={className.label}>
      {schemaText.field()}
      <ResourceMapping
        fieldFilter={excludeNonLiteral}
        isRequired
        mapping={[
          mapping,
          (mapping): void => {
            if (mapping !== undefined && mapping?.length > 1)
              softError('Expected mapping length to be no more than 1');
            const field = mapping?.[0];
            if (field?.isRelationship === true) {
              softError(
                'Did not expect relationship field in field formatter mapping'
              );
            } else {
              setFieldFormatter({ ...fieldFormatter, field });
            }
          },
        ]}
        openIndex={openIndex}
        table={fieldFormatter.table}
      />
    </div>
  );
}

const excludeNonLiteral = (mappingData: MappingLineData): MappingLineData => ({
  ...mappingData,
  fieldsData: Object.fromEntries(
    Object.entries(mappingData.fieldsData).filter(([name, fieldData]) => {
      if (fieldData.tableName !== undefined) return false;
      const field: LiteralField | Relationship | undefined =
        mappingData.tableName === undefined
          ? undefined
          : genericTables[mappingData.tableName].field[name];
      if (field === undefined) return false;
      return (
        !field.isReadOnly && !field.isVirtual && !field.overrides.isReadOnly
      );
    })
  ),
});

function FieldFormatterPreview({
  fieldFormatter,
}: {
  readonly fieldFormatter: FieldFormatter;
}): JSX.Element | null {
  const resolvedFormatter = React.useMemo(
    () => resolveFieldFormatter(fieldFormatter, 0),
    [fieldFormatter]
  );
  const doFormatting = React.useCallback(
    (resources: RA<SpecifyResource<AnySchema>>) =>
      resources.map((resource) =>
        formatterToPreview(resource, fieldFormatter, resolvedFormatter)
      ),
    [fieldFormatter, resolvedFormatter]
  );
  const catalogNumberPlaceholder =
    fieldFormatter.table?.name === 'CollectionObject' &&
    fieldFormatter.field?.name === 'catalogNumber' &&
    resolvedFormatter?.canAutonumber() === true
      ? resolvedFormatter.defaultValue
      : undefined;
  return typeof fieldFormatter.table === 'object' &&
    hasTablePermission(fieldFormatter.table.name, 'read') ? (
    <>
      {catalogNumberPlaceholder !== undefined && (
        <NextCatalogNumberPreview
          key={JSON.stringify([
            fieldFormatter.name,
            catalogNumberPlaceholder,
            fieldFormatter.parts,
          ])}
          formatterName={fieldFormatter.name}
          placeholder={catalogNumberPlaceholder}
        />
      )}
      <FieldFormatterPreviewField
        field={fieldFormatter.field}
        resolvedFormatter={resolvedFormatter}
      />
      <ResourcePreview
        doFormatting={doFormatting}
        table={fieldFormatter.table}
      />
    </>
  ) : null;
}

function NextCatalogNumberPreview({
  formatterName,
  placeholder,
}: {
  readonly formatterName: string;
  readonly placeholder: string;
}): JSX.Element {
  const [value, setValue] = React.useState<string | null>();
  const [isLoading, setIsLoading] = React.useState(false);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button.Small
        disabled={isLoading}
        onClick={(): void => {
          setIsLoading(true);
          const query = new URLSearchParams({
            formatter: formatterName,
            placeholder,
          });
          ajax<{ readonly value: string | null }>(
            `/series/next_catalog_number/?${query.toString()}`,
            {
              headers: { Accept: 'application/json' },
              cache: 'no-store',
              errorMode: 'silent',
            }
          )
            .then(({ data }) => setValue(data.value))
            .finally(() => setIsLoading(false))
            .catch(() => setValue(null));
        }}
      >
        {resourcesText.previewNextCatalogNumber()}
      </Button.Small>
      <span aria-live="polite">
        {isLoading ? (
          commonText.loading()
        ) : value === null ? (
          resourcesText.nextCatalogNumberUnavailable()
        ) : value === undefined ? undefined : (
          <code>{value}</code>
        )}
      </span>
    </div>
  );
}

function formatterToPreview(
  resource: SpecifyResource<AnySchema>,
  fieldFormatter: FieldFormatter,
  resolvedFormatter: UiFormatter | undefined
): string {
  if (resolvedFormatter === undefined)
    return resourcesText.formatterPreviewUnavailable();

  const field = fieldFormatter.field;
  if (field === undefined) return '';

  const value = String(resource.get(field.name) ?? '');
  if (value.length === 0) return resolvedFormatter.defaultValue;

  const status = formatStatus(resolvedFormatter, value);
  const formatted = resolvedFormatter.format(value);
  return status === undefined
    ? (formatted ?? value)
    : `${formatted ?? value} · ${status}`;
}

function formatStatus(
  formatter: UiFormatter,
  value: string
): string | undefined {
  if (formatter.parse(value) !== undefined)
    return formatter.toleranceRules.length > 0
      ? resourcesText.primaryFormat()
      : undefined;
  const rule = formatter.findToleranceRule(value);
  return rule === undefined
    ? resourcesText.nonConformingInline()
    : resourcesText.acceptedByToleranceRule({ name: rule.name });
}

function FieldFormatterPreviewField({
  field,
  resolvedFormatter,
}: {
  readonly field: LiteralField | undefined;
  readonly resolvedFormatter: UiFormatter | undefined;
}): JSX.Element | null {
  const [value, setValue] = React.useState<string>('');
  const parser = React.useMemo(
    () =>
      field === undefined || resolvedFormatter === undefined
        ? { type: 'text' as const }
        : fieldFormatterToParser(field, resolvedFormatter),
    [field, resolvedFormatter]
  );

  const validationAttributes = getValidationAttributes(parser);
  return resolvedFormatter === undefined ? null : (
    <div>
      <Label.Block>
        {resourcesText.exampleField()}
        <Input.Generic
          type="text"
          value={value}
          onValueChange={setValue}
          {...validationAttributes}
          required={false}
        />
      </Label.Block>
      <p aria-live="polite">
        {value === '' ? undefined : formatStatus(resolvedFormatter, value)}
      </p>
    </div>
  );
}
