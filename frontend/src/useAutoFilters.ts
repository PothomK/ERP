import { useCallback, useLayoutEffect, useRef } from 'react';
import type { FormInstance } from 'antd';
import { useLocation } from 'react-router-dom';

// URL filters are committed state; the form can hold text while it is being typed.
export function useAutoFilters<T extends { q?: string }>({ form, values, onApply, refresh }: {
  form: FormInstance<T>;
  values: T;
  onApply: (values: T) => boolean;
  refresh: () => void;
}) {
  const location = useLocation();
  const latest = useRef({ values, onApply, refresh });
  latest.current = { values, onApply, refresh };
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const generation = useRef(0);
  const composing = useRef(false);

  const cancel = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    generation.current++;
  }, []);

  useLayoutEffect(() => {
    cancel();
    composing.current = false;
    form.setFieldsValue(latest.current.values as Parameters<typeof form.setFieldsValue>[0]);
    return cancel;
  }, [form, location.key, cancel]);

  async function apply() {
    const current = ++generation.current;
    // AntD starts its field/dependency validation after onValuesChange returns.
    // Validate last, so that pass does not invalidate our result as out-of-date.
    await Promise.resolve();
    if (current !== generation.current || composing.current) return;
    // Invalid date ranges remain visible for correction, without sending a request.
    try {
      const validated = await form.validateFields();
      if (current === generation.current && !composing.current) latest.current.onApply(validated);
    } catch { /* Form.Item displays validation errors. */ }
  }

  function scheduleText() {
    cancel();
    if (composing.current) return;
    if (!String(form.getFieldsValue().q || '').trim()) apply();
    else timer.current = setTimeout(apply, 300);
  }

  return {
    onValuesChange(changed: Partial<T>) {
      if (Object.prototype.hasOwnProperty.call(changed, 'q')) scheduleText();
      else { cancel(); apply(); }
    },
    onCompositionStart() { composing.current = true; cancel(); },
    onCompositionEnd() { composing.current = false; scheduleText(); },
    reset(defaults: T) {
      cancel();
      composing.current = false;
      form.setFieldsValue(defaults as Parameters<typeof form.setFieldsValue>[0]);
      if (!latest.current.onApply(defaults)) latest.current.refresh();
    },
  };
}
