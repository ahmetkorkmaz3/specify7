import { isDisjointWith, JS, NFA } from 'refa';

import { resourcesText } from '../../localization/resources';
import { resolveFieldFormatter } from '.';
import type { FieldFormatter } from './spec';

// Compare accepted languages, including placeholders. Checking examples alone
// misses partial intersections such as ACC-### and ACC-1##.
export function formatConflict(definition: FieldFormatter):
  | {
      readonly index: number;
      readonly message: string;
    }
  | undefined {
  if (definition.alternatives.length === 0) return undefined;
  const variants = resolveFieldFormatter(definition, 0)?.variants ?? [];
  try {
    const machines = variants.map(({ inputPattern }) => {
      // eslint-disable-next-line require-unicode-regexp
      const parsed = JS.Parser.fromLiteral(new RegExp(inputPattern)).parse();
      return NFA.fromRegex(
        parsed.expression,
        { maxCharacter: parsed.maxCharacter },
        {},
        new NFA.LimitedNodeFactory(2048)
      );
    });
    for (const [right, machine] of machines.entries()) {
      for (let left = 0; left < right; left++) {
        if (!isDisjointWith(machines[left], machine, 10000))
          return {
            index: right,
            message: resourcesText.overlappingFormats({
              first: left + 1,
              second: right + 1,
            }),
          };
      }
    }
    return undefined;
  } catch {
    return { index: 1, message: resourcesText.unverifiableFormats() };
  }
}
