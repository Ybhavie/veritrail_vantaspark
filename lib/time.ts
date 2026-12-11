// Value for a datetime-local input in the browser's own time zone.
export function localInputValue(d = new Date()) {
  const off = d.getTimezoneOffset();
  return new Date(d.getTime() - off * 60000).toISOString().slice(0, 16);
}

export function fromLocalInput(v: string) {
  return new Date(v).toISOString();
}
