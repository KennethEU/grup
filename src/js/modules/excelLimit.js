// excelLimit.js: Excels egen grænse for, hvor lang en celle må være.
//
// En celle i en .xlsx-fil kan højst have 32.767 tegn. Er én celle længere,
// nægter Excel-biblioteket at skrive filen, og så fik læreren ingen af sine
// klasser med ud, kun en engelsk fejlbesked (633. gennemsyn). En så lang celle
// kan fx komme af et glemt anførselstegn i en CSV-fil, hvor resten af filen ender
// i én celle. Derfor klippes teksten af, og læreren får at vide hvor.

export const EXCEL_MAX_CHARS = 32767;

/**
 * Klip for lange tekster i et ark af. Kaldes, lige før arket skrives.
 *
 * @param {Object} sheet  et ark fra SheetJS. Rettes på stedet.
 * @returns {string[]} kolonnerne med en klippet celle, nævnt ved teksten i
 *   øverste række (ellers bogstavet). Tom, når intet er klippet.
 */
export function clipLongCells(sheet) {
    const columns = new Set();
    for (const [address, cell] of Object.entries(sheet)) {
        // "!ref", "!cols" og lignende er oplysninger om arket, ikke celler.
        if (address.startsWith('!') || typeof cell?.v !== 'string' || cell.v.length <= EXCEL_MAX_CHARS) continue;
        let text = cell.v.slice(0, EXCEL_MAX_CHARS);
        // En emoji fylder to tegn. Klip den ikke midt over.
        if (/[\uD800-\uDBFF]$/.test(text)) text = text.slice(0, -1);
        cell.v = text;
        columns.add(address.replace(/\d+$/, ''));
    }
    return [...columns].map(letters => {
        const heading = String(sheet[`${letters}1`]?.v ?? '').replace(/\s+/g, ' ').trim();
        if (!heading) return letters;
        return heading.length > 40 ? `${heading.slice(0, 40)}…` : heading;
    });
}

/** Grunden, som begge Excel-udgange giver, når en tekst er klippet af. */
export const CLIPPED_REASON = 'Excel kan højst have 32.767 tegn i en celle. Hele teksten står stadig i grup.dk.';
