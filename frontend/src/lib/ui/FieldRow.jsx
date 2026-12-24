/**
 * Short, related fields on one line, each with an equal share of it. They stack when a share would be
 * narrower than `min`. Long text (names, notes, addresses) goes on its own line instead.
 */
export function FieldRow({ min, className = '', style, children, ...rest }) {
  return <div {...rest} className={`ds-field-row ${className}`.trim()} style={min ? { '--field-min': min, ...style } : style}>{children}</div>;
}

export default FieldRow;
