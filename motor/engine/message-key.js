// Eleverne i en besked som en del af nøglen for "samme besked". Bruges af
// motoren (messageKey, coversWarning) og af appen (issueKey, resultSlot,
// ruleMarks.js og AvoidTab.vue), så de altid er enige.
//
// Rækkefølgen er ligegyldig, undtagen i Gerne med én af: der står
// hovedpersonen først, og Anna → Bo eller Carl er en anden aftale end
// Bo → Anna eller Carl. Med sorterede elever fik tre venner, der ønsker
// hinanden, samme nøgle, og kun ét af de tre brudte ønsker blev nævnt (616.).
// Er der kun to elever, siger de to ønsker det samme ("Anna står ikke med Bo"),
// så dér tæller hovedpersonen ikke, og læreren får én besked.
//
// `agreement: 'prefer'` står på beskeden: efter kørslen har Undgå hinanden og
// Gerne med én af samme kode, og de må ikke dække hinanden.
export function studentsKey({ students = [], agreement = null }) {
  const ids = (students || []).map(String);
  if (agreement !== 'prefer') return JSON.stringify([...ids].sort());
  const [main, ...partners] = ids;
  return JSON.stringify(['prefer', ...(partners.length > 1 ? [main, ...partners.sort()] : [...ids].sort())]);
}
