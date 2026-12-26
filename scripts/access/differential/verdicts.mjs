// A read can race the disposable server's append. Only the newline commits
// a verdict. Retry any partial line on the next read, including split Unicode.
export function verdictReader(snapshot) {
  let offset = 0;
  return () => {
    const text = snapshot();
    const end = text.lastIndexOf('\n') + 1;
    const rows = text.slice(offset, end).split('\n').filter(Boolean).map(line => JSON.parse(line));
    offset = end;
    return rows;
  };
}
