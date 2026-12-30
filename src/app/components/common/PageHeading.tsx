import { ReactNode } from 'react';
import { Info } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip';

/**
 * A page title with its description folded into an info icon
 * (v-page-heading-tooltip).
 *
 * <p>The standing rule, set by the user on 2026-12-30 and applying to
 * every new app and module from here on: the heading is the title
 * alone, and the sentence that used to sit under it lives in a tooltip
 * on a small icon beside it. Someone who already knows the screen sees
 * a clean heading; someone who does not can ask, in the same gesture,
 * on every page.
 *
 * <p>It is the same {@link Info} icon and the same tooltip the
 * {@code StatCard} hint already uses, deliberately: one icon, one
 * meaning, so learning it on a tile teaches it on a heading.
 *
 * <p>The trigger is a real {@code <button>} rather than a span, so the
 * description is reachable by keyboard and by tap, not only by a mouse
 * that happens to hover.
 */
export function PageHeading({
  title, description, size = 'lg', className,
}: {
  title: ReactNode;
  /** The sentence that used to live under the title. Omitted, no icon
   *  is drawn — an icon that explains nothing is noise. */
  description?: ReactNode;
  /** `lg` is the page-header-strip heading (text-3xl); `sm` matches the
   *  pages that head themselves with text-2xl. Both exist in this app
   *  and this component does not try to settle that argument. */
  size?: 'lg' | 'sm';
  className?: string;
}) {
  const heading = size === 'lg'
    ? 'text-3xl font-bold'
    : 'text-2xl font-semibold text-gray-900';
  return (
    <div className={`flex items-center gap-2 min-w-0 ${className ?? ''}`}>
      <h1 className={heading}>{title}</h1>
      {description ? (
        <TooltipProvider delayDuration={120}>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="inline-flex items-center text-gray-400 hover:text-gray-600 shrink-0
                           rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
                aria-label={typeof title === 'string' ? `About ${title}` : 'About this page'}
              >
                <Info className="h-4 w-4" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom" align="start"
              className="max-w-sm text-xs leading-relaxed">
              {description}
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      ) : null}
    </div>
  );
}

export default PageHeading;
