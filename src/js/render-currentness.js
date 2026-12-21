/**
 * Whether a generated file still belongs to the design as it stands. A file
 * is made from the parameters and from everything else a render reads (the
 * source, the project files, the main file, the libraries), which the state
 * manager counts as one revision. Equal parameters alone prove nothing after
 * a source edit.
 *
 * @license GPL-3.0-or-later
 */

/**
 * @param {{data?: *, format?: string, paramsHash?: string, inputsRevision?: number}|null} output
 *   The generated file as stored in state
 * @param {{format: string, paramsHash: string, inputsRevision: number}} wanted
 *   What the file would have to be made from now
 * @returns {boolean}
 */
export function isOutputCurrent(
  output,
  { format, paramsHash, inputsRevision }
) {
  if (!output?.data) return false;
  if (typeof output.inputsRevision !== 'number') return false;
  return (
    (output.format || 'stl').toLowerCase() === String(format).toLowerCase() &&
    output.paramsHash === paramsHash &&
    output.inputsRevision === inputsRevision
  );
}
