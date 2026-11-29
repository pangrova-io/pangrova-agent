import { Children, cloneElement, isValidElement, useId, type ReactElement, type ReactNode } from 'react';
import { cx } from '../../lib/utils';

export function Field({
  label,
  hint,
  error,
  children,
  className = '',
}: {
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
  className?: string;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = error ? errorId : hint ? hintId : undefined;
  const control = Children.map(children, (child) => isValidElement(child)
    ? cloneElement(child as ReactElement<{ id?: string; 'aria-describedby'?: string }>, {
      id,
      'aria-describedby': describedBy,
    })
    : child);
  return (
    <div className={cx('field', className)}>
      <div className="field__label-row">
        <label className="field__label" htmlFor={id}>{label}</label>
        {hint ? <span id={hintId} className="field__hint">{hint}</span> : null}
      </div>
      <div className="field__control">{control}</div>
      {error ? <p id={errorId} className="field__error">{error}</p> : null}
    </div>
  );
}

export function FormGrid({ children }: { children: ReactNode }) {
  return <div className="form-grid">{children}</div>;
}
