export function SpectrumMark({ size = 20 }) {
  return (
    <span className="spectrum-mark" style={{ height: size, width: size + 2 }} aria-hidden="true">
      <i />
      <i />
      <i />
      <i />
      <i />
    </span>
  );
}
