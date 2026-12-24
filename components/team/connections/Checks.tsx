"use client";

/** A titled list of checkboxes. */
export function Checks({
  legend,
  options,
  value,
  onChange,
}: {
  legend: string;
  options: { id: string; label: string; hint?: string }[];
  value: string[];
  onChange: (value: string[]) => void;
}) {
  return (
    <fieldset className="vt-conn-checks">
      <legend>{legend}</legend>
      {options.map((o) => (
        <label key={o.id}>
          <input
            type="checkbox"
            checked={value.includes(o.id)}
            onChange={(e) =>
              onChange(e.target.checked ? [...value, o.id] : value.filter((id) => id !== o.id))
            }
          />
          <span>
            {o.label}
            {o.hint ? <small>{o.hint}</small> : null}
          </span>
        </label>
      ))}
    </fieldset>
  );
}
