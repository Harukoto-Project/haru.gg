import { useRef, useState } from 'react';

export function usePaneWidth(
  key: string,
  initial: number,
  min: number,
  max: number,
) {
  const [width, setWidth] = useState(() => {
    const stored = Number(window.localStorage.getItem(key));
    return stored >= min && stored <= max ? stored : initial;
  });

  function resize(value: number) {
    setWidth(Math.max(min, Math.min(max, Math.round(value / 4) * 4)));
  }

  function save() {
    window.localStorage.setItem(key, String(width));
  }

  return { width, min, max, resize, save };
}

export function PaneDivider({
  pane,
  id,
  label,
  reversed = false,
}: {
  pane: ReturnType<typeof usePaneWidth>;
  id: string;
  label: string;
  reversed?: boolean;
}) {
  const drag = useRef<{ x: number; width: number }>(null);
  const direction = reversed ? -1 : 1;

  return (
    <div
      className="pane-divider"
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation="vertical"
      aria-controls={id}
      aria-valuemin={pane.min}
      aria-valuemax={pane.max}
      aria-valuenow={pane.width}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        const target = event.currentTarget;
        target.focus();
        target.setPointerCapture(event.pointerId);
        drag.current = { x: event.clientX, width: pane.width };
      }}
      onPointerMove={(event) => {
        if (!drag.current) return;
        pane.resize(
          drag.current.width + (event.clientX - drag.current.x) * direction,
        );
      }}
      onLostPointerCapture={() => {
        drag.current = null;
        pane.save();
      }}
      onBlur={pane.save}
      onKeyDown={(event) => {
        const steps = {
          ArrowLeft: pane.width - 8 * direction,
          ArrowRight: pane.width + 8 * direction,
          Home: pane.min,
          End: pane.max,
        };
        if (!(event.key in steps)) return;
        event.preventDefault();
        pane.resize(steps[event.key as keyof typeof steps]);
      }}
    />
  );
}
