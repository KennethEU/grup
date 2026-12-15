// Udskriv-knappen i gruppeoversigten (overview.js skriver vinduet).
//
// Knappen fik før sin handling som onclick="window.print()" i selve HTML'en.
// En Content-Security-Policy uden 'unsafe-inline' (forslag 405.) afviser den
// slags, og vinduet arver grup.dk's politik. En fil fra grup.dk selv er altid
// tilladt. Filen ligger i vinduet selv, så knappen virker også, efter at
// grup.dk-fanen er lukket.
document.querySelectorAll('.print-btn').forEach((btn) => {
    btn.addEventListener('click', () => window.print());
});
