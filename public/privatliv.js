// Kontaktadressen på privatlivssiden.
//
// Linket bygges her, så spambots ikke finder adressen i HTML'en. Koden stod
// før i et <script> i selve siden, men en Content-Security-Policy uden
// 'unsafe-inline' (forslag 405.) afviser den slags. En fil fra grup.dk selv er
// altid tilladt.
const u = 'km', d = 'dida.dk';
document.querySelectorAll('.contact-link').forEach((el) => {
    el.href = 'mailto:' + u + '@' + d;
    el.textContent = u + '@' + d;
});
