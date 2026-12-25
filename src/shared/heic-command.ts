/**
 * The command that builds the dynamic wallpaper from an export folder, for the user to run in
 * Terminal. Full paths, so it works from any folder. The HEIC goes next to the export folder, not
 * in it: exporting the tour again replaces the folder and everything inside.
 */
export function heicCommand(workspace: string, slug: string): string {
  const folder = `${workspace}/exports/${slug}`;
  return `wallpapper -i ${shellQuote(`${folder}/wallpapper.json`)} -o ${shellQuote(`${folder}.heic`)}`;
}

/** `text` as one shell argument: as it is when nothing in it is special, else single-quoted. */
function shellQuote(text: string): string {
  return /^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replaceAll("'", `'\\''`)}'`;
}
