# Catalog number tolerance

Use a primary catalog number format for new collection objects and add named tolerance rules for legacy series. Specify checks the primary format first. A number accepted by a tolerance rule keeps its original format and stays outside the auto-numbering sequence. A number must match the primary format or a tolerance rule to be accepted.

## Configure a formatter

1. In the target collection, open **App Resources** and edit the **Field Formatters** (`UIFormatters`) resource. Open the formatter for **Collection Object → Catalog Number**. You can also open it from the **Catalog Number** field in **Schema Config**.
2. Keep the **Primary format** assigned to the collection or collection object type that should use the rules. For example, to build `MNHN-IC-#########`, use **Add Field** to add a **Constant** part with the value `MNHN-IC-`, followed by a **Numeric** part with **Size** set to `9` and **Auto-number** enabled.
3. Under **Tolerated catalog number formats**, choose **Add tolerance rule**. Enter a unique **Name** and a **Regular expression**. Each rule matches the entire catalog number. Use syntax shared by JavaScript and Python, such as `[0-9]{4}` for exactly four digits. Enter the pattern directly, without `/` delimiters.
4. Enter an optional **Example** that matches the rule. If the example also matches the primary format, Specify treats it as a primary-format value. Select **Save rule** and repeat for each legacy series.
5. Close the formatter dialog and select **Save** in the App Resource editor. If you created a formatter, select it as the collection's **Catalog Number Format** in **System Config** or assign it to the intended collection object type. A type-specific formatter takes precedence over the collection format.

These rules cover a separate series and older short numbers for the primary format `MNHN-IC-#########`.

| Name | Regular expression | Example |
| --- | --- | --- |
| Ichthyology 1893 | `^MNHN-AC-1893-[0-9]{4}$` | `MNHN-AC-1893-0412` |
| Short Ichthyology numbers | `^MNHN-IC-[0-9]{1,8}$` | `MNHN-IC-4512` |

## Test the formatter and preview the sequence

- Use **Example Field** to test a primary-format value, a legacy value, and a value that should be rejected. For the sample above, try `MNHN-IC-000123458`, `MNHN-AC-1893-0412`, and `MNHN-AC-1893-41`.
- Use **Search** in the formatter preview to check existing records against the rules. The preview identifies accepted legacy values by rule name and flags nonconforming values.
- Select **Preview next catalog number** to see the next value for the saved primary format. The preview leaves the number available for the next save. Another user or upload can claim it first.

## Enter or edit collection objects

For a new record, keep the catalog number placeholder, such as `MNHN-IC-#########`, and save to generate the next number. To enter a legacy number, replace the placeholder with the complete value. The form shows **Accepted by tolerance rule** with the matching name. Existing records with a tolerated number can be edited and saved with that number.

## Upload records in WorkBench

1. Map the dataset column to **Collection Object → Catalog Number**. If the formatter is assigned to a collection object type, also map **Collection Object Type → Name** so WorkBench can select that formatter.
2. Enter the full catalog number for rows with an assigned number. To allocate numbers for new records, leave their catalog number cells blank. This uses the primary sequence when the formatter has tolerance rules and an auto-number placeholder. A column default in the upload mapping takes precedence over blank-cell auto-numbering.
3. Select **Validate**, correct any catalog number format errors, then select **Upload**. A validation run leaves the sequence available for the upload.

If the largest primary-format number is `MNHN-IC-000123458`, a valid upload with the rows below assigns `MNHN-IC-000123459` and `MNHN-IC-000123460` to the two blank cells, in row order.

| Catalog Number | Result |
| --- | --- |
| *(blank)* | `MNHN-IC-000123459` |
| `MNHN-AC-1893-0412` | Stored as `MNHN-AC-1893-0412` |
| `MNHN-IC-4512` | Stored as `MNHN-IC-4512` |
| *(blank)* | `MNHN-IC-000123460` |

## Use the API

When creating a collection object, send the primary-format placeholder in `catalognumber` to request the next number, or send the full legacy number to store it through a tolerance rule. When changing an existing object's number, send the full value. A changed number that matches neither the primary format nor a tolerance rule returns HTTP `400` with a `FormatMismatch` error.
