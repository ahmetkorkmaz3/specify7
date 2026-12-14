# Field format tolerance

Use a tolerance rule to accept older values in a formatted field. Specify checks the primary format first. If only a tolerance rule matches, Specify keeps the value as entered and excludes it from auto-numbering.

## Configure a field

1. In **Schema Config**, select a field such as **Accession → Accession Number** and open its formatter. You can also edit **Field Formatters** (`UIFormatters`) in **App Resources**. Changes to a shared formatter apply wherever it is assigned.
2. Keep the existing format or build one with **Add Field**. For `ACC-###`, add a **Constant** part with value `ACC-` and a **Numeric** part with **Size** set to `3` and **Auto-number** enabled. Tolerance rules also work without auto-numbering.
3. Under **Tolerance rules**, select **Add tolerance rule**. Enter a unique **Name** and a **Regular expression**, then select **Save rule**. For example, use `OLD-[0-9]{3}` to accept `OLD-007`. Patterns match the entire value. Use syntax supported by both JavaScript and Python and omit the surrounding slashes.
4. Test values in **Example Field** or use **Search** to check existing records. Only invalid values are flagged.
5. Save the resource and make sure the field uses the formatter. For **Collection Object → Catalog Number**, assign the formatter in **System Config** or on the collection object type. The type assignment takes precedence.

## Enter values

With the example above, if the highest primary value is `ACC-020`, the following results apply to a new record.

| Input | Result |
| --- | --- |
| `ACC-###` | Generates `ACC-021` on save |
| `OLD-999` | Stores `OLD-999` without advancing the sequence |
| `OLD-99` | Fails validation because a digit is missing |

**Preview next value** shows the next number for the saved formatter without reserving it. Another save or upload can claim it first.

In a form or API request, use the placeholder on creation to generate a number. When editing a value, supply the complete value. The API returns HTTP `400` with `FormatMismatch` for a changed value that fails both checks.

## Upload with WorkBench

Map the column to the formatted field. For type-specific catalog numbers, also map **Collection Object Type → Name**. Enter complete values or leave cells blank to generate numbers in row order when the formatter has tolerance rules and an auto-number placeholder. A mapped default takes precedence.

Select **Validate**, correct any errors, then select **Upload**. Validation leaves the sequence unchanged.
