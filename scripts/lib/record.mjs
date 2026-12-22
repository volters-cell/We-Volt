/* Putting a field on a record where a reader of the file would look for it.
 *
 * The records are read by people too, in the repository, and JSON keeps the
 * order it is written in: the number of votes a text needed belongs beside the
 * rule it follows from, not at the end behind seven hundred ballots.
 */

/* Set `name` to `value`, right after the field `before` where it is new. A null
   takes it off again. Returns whether anything changed. */
export function setAfter(record, name, value, before) {
  if (value === null || value === undefined) {
    if (!(name in record)) return false;
    delete record[name];
    return true;
  }
  if (name in record) {
    if (JSON.stringify(record[name]) === JSON.stringify(value)) return false;
    record[name] = value;
    return true;
  }
  const entries = Object.entries(record);
  entries.forEach(function (entry) { delete record[entry[0]]; });
  entries.forEach(function (entry) {
    record[entry[0]] = entry[1];
    if (entry[0] === before) record[name] = value;
  });
  if (!(name in record)) record[name] = value;
  return true;
}
