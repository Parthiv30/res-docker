import { snapshot } from './geometry';
import { horizontalOverflow } from './overflow';
import { clippedText } from './text';
import { layoutOverflow } from './layout';
import { oversizedMedia } from './media';
import { smallTouchTargets } from './touch';
import { overlappingElements } from './overlap';

export function measure() {
  const { context, truncated } = snapshot();
  const findings = [];
  let limited = truncated;
  for (const detect of [horizontalOverflow, clippedText, layoutOverflow, oversizedMedia, smallTouchTargets, overlappingElements]) {
    let count = 0;
    for (const finding of detect(context)) {
      if (++count > 12) {
        limited = true;
        break;
      }
      findings.push(finding);
    }
  }

  return {
    findings, truncated: limited, actual: { width: context.width, height: context.height },
    scrollOffset: { x: scrollX, y: scrollY },
  };
}
