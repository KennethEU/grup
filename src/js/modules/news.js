// news.js: den lærervendte liste over nye funktioner i grup.dk.
//
// Ligger i sit eget modul, fordi TO steder læser den: nyhedsvinduet
// (NewsDialog.vue) viser listen, og "Om Grupper" (HelpView.vue) viser datoen
// på den nyeste entry som "sidst opdateret".
//
// KUN NYE FUNKTIONER (Kenneth 7/12 2026): tilføj en entry ØVERST, når læreren
// kan noget nyt. Rettelser får ingen entry; de står i git-loggen. Før august
// 2026 står kun de vigtigste funktioner. Se retningslinjerne (forbudte ord,
// tone) i docs/grupper.md → "Nyheder-dialog".
//
// Format: { date: 'YYYY-MM-DD', title, type: 'feature', body }
// En body kan have flere afsnit adskilt af \n; de vises som punkter.

// Nyeste først. Skrevet til lærere uden koderfaring: hvad du ser og kan gøre,
// ikke teknik. Hold en ny entry kort og konkret: "Hvad er nyt?" og "Hvornår
// er det nyttigt?"
export const NEWS = [
    {
        date: '2026-12-25',
        title: 'Importér flere ark fra samme Excel-fil på én gang',
        type: 'feature',
        body: 'Har filen et ark til hver klasse, kan du nu sætte flueben ved flere af dem. Hvert ark bliver til sin egen klasse med arkets navn, fx 2a, 2b og 2c. Før skulle du vælge filen forfra for hver klasse.\nNår du sætter en liste ind, bliver knappen "Opret klasse" nu stående nederst på skærmen, så du ikke skal rulle ned til den.'
    },
    {
        date: '2026-12-25',
        title: 'Klassen kommer med, når du sætter en hel årgang ind',
        type: 'feature',
        body: 'Står eleverne under hinanden med "2a", "2b" og "2c" som overskrifter, laver Grupper nu en kolonne, der hedder Klasse. Så kan du fx bruge Fordel til at blande klasserne eller Opdel til at holde dem hver for sig.'
    },
    {
        date: '2026-12-25',
        title: 'Erstat elevlisten kan kende to elever med samme navn',
        type: 'feature',
        body: 'Hedder to elever det samme, bruger "Erstat elevlisten" nu holdet til at skille dem ad. Det kræver, at både klassen og den nye liste har en kolonne, der hedder Hold eller Klasse. Du kan se, hvem der blev kendt på holdet, før du trykker.'
    },
    {
        date: '2026-12-25',
        title: 'Gruppeopskriften siger det, når kun få elever har et tal',
        type: 'feature',
        body: 'Har kun 9 af 27 elever en karakter, ser Ensartede, Balancér og Saml hurtigt ud til at være opfyldt. Nu står der "Kun 9 af 27 elever har et tal i Karakter. Resten placeres frit." Så opdager du en halvt udfyldt kolonne, før grupperne står på tavlen.'
    },
    {
        date: '2026-12-25',
        title: 'Se, hvem aftalen gælder, før du laver den',
        type: 'feature',
        body: 'Trykker du på "Lav aftale" i elevlisten, står navnene på de markerede elever nu øverst i menuen. Så ser du også et glemt flueben længere oppe i listen.'
    },
    {
        date: '2026-12-25',
        title: 'En ny elev kommer ikke til at sidde alene',
        type: 'feature',
        body: 'Er alle i en gruppe væk i dag, sætter "Tilføj efternøler" ikke længere en ny elev alene i den gruppe. Er der flere nye, kan de sidde der sammen. En elev, der kommer tilbage til sin egen gruppe, bliver i den.'
    },
    {
        date: '2026-12-25',
        title: 'En låst gruppe får også emne, når emnerne følger Opdel',
        type: 'feature',
        body: 'Får grupperne deres emner fra Opdel, får en låst gruppe uden emne nu også sit, næste gang du danner grupper. Har den låste gruppe allerede et emne, beholder den det.'
    },
    {
        date: '2026-12-25',
        title: 'Et klik på en klasse åbner klassen',
        type: 'feature',
        body: 'Læser du i Om programmet, Pædagogisk guide eller Privatliv, og vælger du en klasse øverst, kommer du nu direkte til klassen. Før skiftede kun navnet.\nTilføjer du en elev, mens Vis står på Kort navn, og skriver du hele navnet, kommer det nu i Navn, og det korte navn bliver regnet ud.'
    },
    {
        date: '2026-12-22',
        title: 'Opløs en gruppe, når flere er væk',
        type: 'feature',
        body: 'Er flere fra samme gruppe væk, så der kun er en eller to tilbage, står der nu "Opløs gruppen" nederst på kortet. Knappen fordeler dem på de andre grupper med de samme regler som "Tilføj efternøler". Du får besked om, hvor de kom hen, og kan trykke "Fortryd".\nDe andre grupper beholder deres numre. De fraværende står uden gruppe, til du sætter dem ind med "Tilføj efternøler".'
    },
    {
        date: '2026-12-22',
        title: 'Se tallene ved Fordel i gruppeopskriften',
        type: 'feature',
        body: 'Når grupperne er dannet, står der nu fx "Dreng pr. gruppe: 1, 1, 1, 1, 1, 1" under Fordel i gruppeopskriften. Så ser du med det samme, om det er jævnt, uden at tælle på kortene. Tallene følger med, når du flytter en elev.'
    },
    {
        date: '2026-12-22',
        title: 'En elev, der har været væk, kommer tilbage til sin egen gruppe, også med emner',
        type: 'feature',
        body: 'Har grupperne emner, kunne "Tilføj efternøler" før flytte en elev til et nyt emne, fordi andre stadig var væk. Nu kommer eleven altid tilbage til sin egen gruppe, medmindre en aftale, Opdel eller Adskil siger andet.\nUndgå hinanden og Adskil går nu også forud for emnerne, når du sætter en ny elev ind.'
    },
    {
        date: '2026-12-22',
        title: 'Ensartede og Saml er kun opfyldt, når grupperne virkelig er ens',
        type: 'feature',
        body: 'Skriver du niveauet som 1, 2 og 3, er en gruppe nu kun ensartet, når ingen er mere end 1 fra hinanden, ligesom med Lav, Middel og Høj. Før talte 1 og 3 sammen som ensartet. Det gælder hele tal med højst 4 fra det laveste til det højeste.\nSaml på en kolonne med ord er kun opfyldt, når hver gruppe har én værdi. Kan det ikke lade sig gøre, siger gruppeopskriften det.'
    },
    {
        date: '2026-12-22',
        title: 'Fordel giver grupperne lige mange, også når de ikke er lige store',
        type: 'feature',
        body: 'Går klassen ikke op i grupper, er nogle af grupperne én elev større end andre. Fordel deler nu jævnt alligevel: 27 elever med 6 drenge i 6 grupper bliver til 1 dreng i hver gruppe. Før kunne de store grupper få 2 og de små ingen.\nGår antallet ikke op, fx 8 drenge i 6 grupper, er der højst én til forskel. Aftaler og regler, der vejer tungere, går stadig forud, og så siger gruppeopskriften, hvis det ikke kunne gå op.'
    },
    {
        date: '2026-12-22',
        title: 'Den øverste af Fordel, Balancér og Ensartede går forud',
        type: 'feature',
        body: 'Har du flere af de tre regler i gruppeopskriften, og kan de ikke alle gå op, kommer den øverste nu først, så den næste, og så videre. Før blev de vejet sammen, så den øverste kunne gå tabt, for at de andre blev lidt pænere.\nEr det vigtigst, at kønnene er jævnt fordelt, så træk Fordel på køn øverst, eller brug pilene. En regel, som klassen eller aftalerne gør umulig, kan stadig ikke gå op, og så siger gruppeopskriften det.'
    },
    {
        date: '2026-12-21',
        title: 'Gruppeopskriften siger det, når en regel mangler en kolonne',
        type: 'feature',
        body: 'Har du tilføjet en regel uden at vælge en kolonne, springer Grupper den over. Nu står der en note om det i gruppeopskriften, når grupperne er dannet. Før blev de dannet uden reglen, og intet sagde det.'
    },
    {
        date: '2026-12-17',
        title: 'Ranger foreslår den rigtige rækkefølge',
        type: 'feature',
        body: 'Ranger foreslår nu Lav, Middel og Høj i stigende orden, ikke alfabetisk. En kolonne, du har lavet med Kategorisér, står i dine reglers rækkefølge.\nVærdier som Andet eller Ved ikke står fra start uden for skalaen. Så regner Grupper med dem som et tomt felt, og du bliver ikke spurgt om dem igen. Hører en af dem til på skalaen, kan du tage den med.'
    },
    {
        date: '2026-12-17',
        title: 'Elever uden en værdi spredes ud over grupperne',
        type: 'feature',
        body: 'Mangler nogle elever en karakter eller et niveau, kommer de nu i hver sin gruppe under Balancér, Ensartede, Klyng og Saml på tal. Før kunne de havne sammen i én gruppe.\nPå en rangeret kolonne er en gruppe nu kun ensartet, når ingen er mere end ét trin fra hinanden. Lav og Høj i samme gruppe tæller altså ikke som ensartet.'
    },
    {
        date: '2026-12-17',
        title: 'En note, når to elever med samme navn står i hver sin gruppe',
        type: 'feature',
        body: 'Har to elever samme navn og står i hver sin gruppe, siger Grupper det i en stille note over grupperne. Så kan du rette det ene navn, fx med et forbogstav, før klassen ser grupperne. Noten står ikke på Vis for klassen.'
    },
    {
        date: '2026-12-15',
        title: 'En efternøler i matrixen kommer også i sin stamgruppe',
        type: 'feature',
        body: 'Tilføjer du en efternøler, mens du står i matrixen, kommer eleven nu både i en stamgruppe og en matrixgruppe med ét tryk. En elev fra papirkurven kommer tilbage i sin egen stamgruppe. Før skulle du bagefter over i Stamgrupperne og tilføje eleven dér også.'
    },
    {
        date: '2026-12-15',
        title: 'Grupperne får elevernes eget emne, når du opdeler efter emne',
        type: 'feature',
        body: 'Har eleverne valgt emne i en kolonne, og bruger du Opdel på den kolonne, får hver gruppe nu det emne, dens elever har valgt, når emnet også står på emnelisten. Før kunne en gruppe med kun Klima-elever få "Energi". Grupper uden ét fælles emne fordeles som før.'
    },
    {
        date: '2026-12-15',
        title: '"Lav aftale" siger, hvor mange der er markeret',
        type: 'feature',
        body: 'Knappen viser nu fx "Lav aftale (3)". Så ser du altid, hvor mange elever aftalen gælder, også dem, der står længere nede i listen.'
    },
    {
        date: '2026-12-13',
        title: 'Matrixopskriften siger det, når matrixgrupperne bliver store',
        type: 'feature',
        body: 'Med "én fra hver stamgruppe" får hver matrixgruppe lige så mange elever, som der er stamgrupper. 40 elever i grupper på 4 giver altså 4 matrixgrupper på 10. Bliver det over 8 elever pr. matrixgruppe, står der nu "Store grupper" under opskriften, og "Skift til grupper på 4" gør det med ét klik. Vil du have de store grupper, så lad den bare stå.'
    },
    {
        date: '2026-12-13',
        title: 'Kort navn: kun fornavnet på gruppekortene',
        type: 'feature',
        body: 'Står eleverne med fulde navne, fx "Mads Peter Lund", så åbn "Vis:" øverst i elevlisten, og vælg "+ Lav kort navn (fornavn)" nederst. Et vindue viser, hvilken kolonne navnene tages fra, og hvordan de korte navne bliver. Er du ikke enig, så vælg selv kolonnen til fornavnet og til efternavnet. Tryk "Lav kolonnen", så kommer der en ny kolonne med fornavnet, og gruppekortene, Vis for klassen og udskriften viser den. Har to elever samme fornavn, får de et bogstav fra efternavnet med, fx "Emil H." og "Emil J.". Står fornavn og efternavn i hver sin kolonne, bruges de begge.\nVil en elev hedde sit fulde fornavn, fx "Anne Marie", så ret elevens celle i kolonnen. Vælger du "+ Udfyld tomme korte navne" senere, fx efter nye elever, fyldes kun de tomme celler, så dine rettelser bliver stående. Vil du lave dem alle forfra, så sæt flueben i vinduet. Under "Vis:" kan du altid skifte tilbage til hele navnet.'
    },
    {
        date: '2026-12-12',
        title: 'Samme klasse i to faner: kun den ene kan rette',
        type: 'feature',
        body: 'Har du den samme klasse åben i to faner, kan du nu kun rette i den ene. Den anden viser klassen med et banner øverst, og du kan stadig se og rulle. Før kunne den anden fane skrive en rettelse væk uden at sige det.\nVil du arbejde i den anden fane, så tryk "Arbejd her i stedet" i banneret. Lukker du den første fane, kan du rette i den anden af sig selv, og den viser det seneste, du har gemt.'
    },
    {
        date: '2026-12-12',
        title: 'Klasselister fra .ods, .txt og .tsv',
        type: 'feature',
        body: 'Under Import & backup kan du nu også hente en klasseliste fra LibreOffice (.ods) og fra en tekstfil (.txt eller .tsv), som Excel gemmer som "Unicode-tekst".'
    },
    {
        date: '2026-12-11',
        title: 'Erstat elevlisten i en klasse, der findes',
        type: 'feature',
        body: 'Har du fået en ny klasseliste fra Lectio, fordi der er kommet nye elever, eller nogle er udmeldt, så gå til Import & backup → Indsæt tekst, og vælg "Erstat elevlisten i" klassen. Før du trykker, ser du, hvem der er nye, og hvem der forsvinder.\nDe elever, der bliver, beholder deres celler, grupper og aftaler. Opskriften, emnerne og Historik bliver, som de er. Før kunne en ny liste kun blive en ny klasse, og så skulle det hele sættes op igen. Er et navn stavet anderledes i den nye liste, står eleven både som ny og som en, der forsvinder, så ret stavemåden først. Du kan fortryde med Ctrl+Z i elevlisten.'
    },
    {
        date: '2026-12-11',
        title: 'Sæt en liste med emner ind på én gang, og efternølere kommer helst i gruppe med deres egne',
        type: 'feature',
        body: 'Har du emnerne i et dokument, i Excel eller på Lectio, så kopiér listen og sæt den ind i emnefeltet i opskriften. Hver linje bliver sit eget emne, og et emne, der allerede står der, springes over. Før blev hele listen til ét langt emne.\nHar du Klyng i opskriften, fx på Sprog, kommer en efternøler nu helst i en gruppe, hvor en anden har samme værdi, også selvom en anden gruppe er mindre. Gruppen bliver dog aldrig større, end opskriften tillader. Er der ikke plads nogen steder, får du en besked som før.'
    },
    {
        date: '2026-12-08',
        title: 'Fravær giver ikke færre matrixgrupper, og ens navne kan skilles ad på Vis for klassen',
        type: 'feature',
        body: 'Er en elev fraværende på matrixdagen, bliver der nu lige så mange matrixgrupper som uden fravær. Før gav 28 elever i 7 stamgrupper på 4 normalt 4 matrixgrupper, men kun 3 større grupper, hvis én manglede. Nu mangler én matrixgruppe bare en fra den stamgruppe i dag, og matrixopskriften siger det. Kommer eleven senere, sætter "Tilføj efternøler" eleven i netop den gruppe. Det gælder, både når du fjerner fluebenet i elevlisten, og når du melder eleven fraværende på gruppekortet.\nHar to elever samme navn, fx to "Emil Hansen", står deres stamgruppe nu med småt ved navnet på Vis for klassen i matrix-runden, fx "Grp 3". Så kan de se, hvilken matrixgruppe der er deres. De andre navne står, som de plejer.'
    },
    {
        date: '2026-12-07',
        title: 'Matrixgrupperne følger med, når stamgrupperne er nye',
        type: 'feature',
        body: 'Danner du nye stamgrupper (eller gendanner andre), dannes matrixgrupperne nu på ny, så snart du går til Matrix-runde. Før stod de gamle matrixgrupper der med en rød besked, og du skulle selv trykke "Dan matrixen igen".\nHar du låst en matrixgruppe, ophæves låsen, når stamgrupperne er nye, for den er sat sammen ud fra de gamle stamgrupper. Der står en besked om det. Vil du have de gamle matrixgrupper tilbage, ligger de under "Tidligere kørsler".\nSmå ændringer vælter ikke matrixen: flytter du en elev, står der en advarsel som før. Tilføjer du en efternøler i en stamgruppe, kommer eleven nu også i en matrixgruppe, og beskeden siger hvilken.'
    },
    {
        date: '2026-12-07',
        title: 'Rangerede kolonner kan ses i elevlisten, og gruppeopskriften ligner en knap',
        type: 'feature',
        body: 'Har du rangeret en kolonne (Ranger, fx Lav, Middel, Høj), står der nu et lille ikon efter kolonnens navn i elevlisten. Peger du på overskriften, ser du rækkefølgen. Så kan du se, hvilke kolonner Ensartede, Balancér og Saml regner med som en skala, uden at åbne Ranger.\nBjælken med gruppeopskriften øverst under Grupper står nu i en ramme med fed skrift og "Rediger" til sidst, så det er tydeligt, at du kan klikke på den for at ændre opskriften.'
    },
    {
        date: '2026-12-06',
        title: 'Backup af alle klasser med ét klik, en note om ens navne og en roligere besked om Fordel',
        type: 'feature',
        body: 'Under Import & backup → Eksportér er alle klasser nu valgt fra start, så en backup af det hele er ét klik på Download backup. Vil du undlade en klasse, så fjern dens flueben. Før var ingen klasser valgt, og første tryk gav bare "Vælg mindst én klasse."\nIndsætter du en klasseliste, hvor to elever har samme navn, står der nu en note under "Sådan bliver klassen", fx "2 elever hedder Emil Hansen". Skriv et mellemnavn eller et forbogstav, før du opretter klassen. Ellers kan du ikke kende dem fra hinanden i Aftaler, på gruppekortene og i udskriften.\nFordel siger nu "grupperne er så lige, som klassen tillader", når hver gruppe har sin rimelige andel af hver værdi, og reglen står som opfyldt. Et eksempel er 66 med "M" og 54 med "K" i 6 grupper: hver gruppe får 11 og 9. Før stod der "går ikke helt op … Det kunne ikke undgås", selv om der ikke var noget at gøre bedre.'
    },
    {
        date: '2026-12-05',
        title: 'Slet flere sessioner på én gang i Historik',
        type: 'feature',
        body: 'I Historik har hver session nu et flueben. Sæt flueben ved dem, du vil af med (eller ved Vælg alle øverst), og tryk Slet de valgte. Du bekræfter én gang, og vinduet nævner de sessioner, du sletter (ved mange: de første tre og antallet af resten). De valgte rækker står med en blå tone, så de er lette at se.\nDet er nyttigt, når browserens lagerplads er ved at være fuld, eller når der har samlet sig mange gamle sessioner. Før skulle hver session slettes for sig.'
    },
    {
        date: '2026-12-02',
        title: 'Ny aftale: Gerne med én af',
        type: 'feature',
        body: 'Under Lav aftale er der en ny slags aftale: Gerne med én af. Markér en elev og de mulige makkere, vælg Gerne med én af, og vælg så, hvem aftalen handler om. Når du danner stamgrupper, kommer eleven helst i gruppe med mindst én af makkerne. Hvem af dem det bliver, kan skifte fra gang til gang.\nDet er nyttigt, når fx en studievejleder ønsker, at en elev har en kendt makker i gruppen, men uden at det altid skal være den samme. Aftalen er ikke et krav: står Adskil altid eller en Undgå hinanden-aftale i vejen, giver den efter, og du får en besked over grupperne. Den gælder også i Matrix-runden, når en af makkerne kommer fra en anden stamgruppe end eleven. Blandingen af stamgrupperne går altid forud.'
    },
    {
        date: '2026-11-16',
        title: 'Antallet af elever står på fanen Elevliste',
        type: 'feature',
        body: 'Fanen Elevliste viser nu, hvor mange elever der er på listen, fx "Elevliste 29". Så kan du med et blik tjekke, at alle fra klassen er kommet med. Tallet tæller også dem, der er væk i dag. På Grupper står stadig, hvor mange der er mødt, og hvor mange der er væk.'
    },
    {
        date: '2026-11-15',
        title: 'Filmklappen afspiller kørslen med det samme',
        type: 'feature',
        body: 'Trykker du på filmklappen på bundbjælken under grupperne, kører afspilningen af den seneste dannelse nu med det samme. Før åbnede knappen en lille menu, hvor du først skulle trykke "Se kørslen" og derefter Afspil. Pause, spoling og hastighed sidder samme sted som før, og et nyt tryk på filmklappen stopper afspilningen igen. Er der ingen kørsel at vise, fx fordi du har flyttet elever siden, står der stadig hvorfor.'
    },
    {
        date: '2026-11-15',
        title: 'Se klassen, før du opretter den',
        type: 'feature',
        body: 'Når du indsætter en klasseliste under Import & backup, står klassen nu under feltet, som den bliver: antallet af elever, kolonnerne og de første elever. Retter du i teksten (fx sletter en linje), ændres den med det samme. Advarsler, der før først kom efter "Opret klasse", står der også.\nDu skal ikke længere vælge, om første linje er overskrifter. Grupper ser det selv (fx "Navn" eller "Køn" øverst), og udsnittet siger, hvad der er valgt. Er første linje kolonnenavne, men bliver læst som en elev, så skriv "Navn" øverst i første kolonne. Er det omvendt, så skriv en ny første linje med "Navn" i første kolonne. Det samme gælder, når du importerer en Excel- eller CSV-fil.\nStår der en titel over listen (fx "Klasse 2bx elevliste" over Navn, Køn, Niveau), springes den over, og kolonnerne læses rigtigt. Før endte hver række i én celle.'
    },
    {
        date: '2026-11-14',
        title: '"Gem som kolonne" skriver ikke oven i sidste uges grupper',
        type: 'feature',
        body: 'Gemmer du grupperne som kolonne i elevlisten, og findes "Stamgrupper" i forvejen (fx fra sidste uge), foreslår vinduet nu "Stamgrupper 2" i stedet. Før var standardvalget den gamle kolonne, og ét tryk skrev oven i den. Så får du en kolonne pr. gang og kan se, hvem der har været sammen før. Vil du hellere overskrive, skriver du bare det gamle navn. Det samme gælder "Matrix Runde".'
    },
    {
        date: '2026-11-14',
        title: 'En elev, der kommer tilbage, bliver i sin gruppe',
        type: 'feature',
        body: 'Markerer du en elev som væk i elevlisten, bliver eleven stående i sin gruppe. Sætter du eleven tilbage med "Tilføj efternøler", bliver eleven nu i sin gruppe, også selvom en anden gruppe er mindre i dag. Så holder de grupper, du har dannet og måske skrevet på tavlen. Kun en "Skal sammen"-aftale, "Opdel", emnet, en "Adskil"-regel, stamgrupperne i matrix eller en "Undgå hinanden"-aftale kan flytte eleven. Vil du have eleven et andet sted hen, kan du trække eleven selv.'
    },
    {
        date: '2026-11-14',
        title: 'Elevlisten sorterer efter den rækkefølge, du har givet en kolonne',
        type: 'feature',
        body: 'Har du givet en kolonnes værdier en rækkefølge (fx Lav, Middel, Høj), sorteres elevlisten nu efter den, når du trykker på kolonnens overskrift, i stedet for alfabetisk (Høj, Lav, Middel). Værdier uden for rækkefølgen og tomme celler står til sidst. Så viser listen kolonnen, som grupperne bliver dannet på den.'
    },
    {
        date: '2026-11-13',
        title: 'Alle advarsler står ét sted i gruppeopskriften',
        type: 'feature',
        body: 'Det, programmet sagde ved sidste dannelse (fx at Fordel på "Køn" ikke går helt op), står nu øverst i gruppeopskriften sammen med de andre advarsler, i stedet for nederst under "Sidste dannelse". Låser du en gruppe eller retter en celle bagefter, forsvinder det, og opskriften prøves igen i baggrunden, så du kan se, om resten kan gå op.\nHenter du en tidligere kørsel frem med samme opskrift som dengang, kommer det, den kørsel sagde, tilbage sammen med mærkerne ved reglerne. Praktisk, når du vil sammenligne to kørsler.'
    },
    {
        date: '2026-11-13',
        title: 'Gem eller slet en klasseliste, der ikke kunne læses',
        type: 'feature',
        body: 'Kunne browseren engang ikke læse din klasseliste, har Grupper lagt den gamle liste til side, så dine klasser kunne reddes. Den indeholder elevnavne. Ligger der sådan en, står der nu en boks øverst under "Import & backup", hvor du kan gemme den som fil og slette den.'
    },
    {
        date: '2026-11-12',
        title: 'Opskriften prøves, mens du skriver den',
        type: 'feature',
        body: 'Når du har ændret noget i gruppeopskriften og holder en kort pause, prøver Grupper nu opskriften af i baggrunden. Ved hver regel kommer et dæmpet mærke, der viser, om reglen kunne holdes, og det, der ikke gik op, står sammen med de andre advarsler øverst i opskriften. Så kan du se det, før du trykker Dan grupper.\nPrøvekørslen danner ikke dine grupper. De dannes først, når du trykker Dan grupper, og dér leder Grupper længere, så resultatet kan blive bedre end prøven.'
    },
    {
        date: '2026-11-10',
        title: 'Grupperne dannes hurtigere',
        type: 'feature',
        body: 'Motoren, der danner grupperne, er blevet hurtigere og giver præcis de samme grupper som før. En klasse med flere regler og et stort hold får typisk deres grupper to til fire gange så hurtigt som før. Hvor mange sekunder det tager, afhænger af computeren: på vores testcomputer er en almindelig klasse med flere regler nu klar på under et sekund (før op til 3 sekunder).\nBeskeden ved Fordel, at noget "kunne ikke undgås", står nu kun, når det er sikkert. Før kunne den sige, at to grupper ikke kunne gå helt op, selvom det kunne lade sig gøre med kun én.'
    },
    {
        date: '2026-11-10',
        title: 'Privatlivspolitikken ligger nu bag skjoldet øverst til højre',
        type: 'feature',
        body: 'Linket "Privatlivspolitik" nederst til højre er væk, fordi det kunne ligge i vejen for krydset til at slette en elev i elevlistens nederste række. Nu finder du privatlivspolitikken øverst på siden bag skjoldet øverst til højre, der hedder "Privatliv & GDPR". Elevlisten går igen helt ned til bunden af skærmen.'
    },
    {
        date: '2026-11-03',
        title: 'Ny gruppemotor: klar med det samme, og du kan se, hvad der lykkedes',
        type: 'feature',
        body: 'Grupper har fået en ny motor til at danne grupperne. Den skal ikke længere hente en stor beregningsmotor, når siden åbner, så Grupper er klar med det samme, og en almindelig klasse har sine grupper på få sekunder. Et stort hold (over 100 elever) kan bruge op til et halvt minut — du kan følge med undervejs og trykke Stop, så beholder du de bedste grupper, motoren har fundet.\nI gruppeopskriften kan du nu se, hvordan det gik ved sidste dannelse: et lille flueben ved hver regel, der blev opfyldt, en streg ved en regel, der ikke kunne gå helt op med klassen, og "alle holdt" eller fx "1 brudt" ved aftalerne. Aftalerne og Adskil altid holdes hver gang, det overhovedet kan lade sig gøre. Har du flere regler af samme slags, fx to gange Fordel, vejer den øverste mest, og du kan bytte om med pilene eller ved at trække i reglen.\nSkal to elever være sammen, men holder en Adskil-regel dem adskilt, stopper Grupper kun, hvis parret virkelig giver flere par i samme gruppe, end klassen alligevel er nødt til. Ellers dannes grupperne, og opskriften siger bagefter, hvilket par det gælder.\nKan grupperne ikke dannes, står dine grupper, som de stod, og du får at vide hvorfor.'
    },
    {
        date: '2026-11-03',
        title: 'Fortryd har fået en knap, og to faner kan dele grupperne',
        type: 'feature',
        body: 'I elevlisten står nu "Fortryd" og "Gentag" i værktøjslinjen. Før kunne du kun fortryde med Ctrl+Z (⌘ Z på Mac), og det skulle du vide. Knapperne er grå, når der ikke er noget at fortryde.\nHar du den samme klasse åben i to faner og danner grupper i den ene, siger den anden det som før. Nu kan du trykke "Hent de nye grupper" i beskeden, så står de samme grupper begge steder. Før skulle du genindlæse siden.\nEn advarsel om, at Klyng har flere forskellige værdier, end der er grupper, eller at for mange elever skal undgå hinanden, står nu i gruppeopskriften, før du trykker "Dan grupper", også første gang. Den står ikke længere én gang til efter dannelsen.'
    },
    {
        date: '2026-10-30',
        title: 'Elevlisten har fået sin egen guide',
        type: 'feature',
        body: 'Første gang du åbner Elevlisten, viser en kort guide i 7 trin, hvad du kan her: skrive i cellerne, sortere, melde fravær, tilføje kolonner, kategorisere og lave aftaler. Du kan altid se den igen med "Vis guide". Knappen står nu samme sted på Elevliste og Grupper: øverst, lige før klassevælgeren.'
    },
    {
        date: '2026-10-27',
        title: 'Grupper har fået en ny udgave: gruppeopskriften',
        type: 'feature',
        body: 'Du danner nu grupper ved at udfylde en gruppeopskrift: sætninger, hvor du vælger reglerne, emnerne og antallet, og så trykker du "Dan grupper". Dine klasser og dit data er de samme som før, kun skærmen er ny.\nVil du bruge den gamle udgave lidt endnu, kan du vælge den, når Grupper spørger, og skifte tilbage med knappen øverst. Den gamle udgave kan bruges til og med 2. november.'
    },
    {
        date: '2026-10-19',
        title: 'Grupper har fået sin egen adresse: grup.dk',
        type: 'feature',
        body: 'Grupper har nu sin helt egen adresse på grup.dk. Værktøjet fungerer præcis som hidtil, og åbner du den gamle adresse dida.dk/grupper, flyttes dine gemte klasser automatisk med over på grup.dk.'
    },
    {
        date: '2026-09-24',
        title: 'Byt to elever: hold eleven over en anden elev',
        type: 'feature',
        body: 'Skal to elever bytte gruppe, kan du nu gøre det med ét træk. Træk den ene elev hen over den anden, og hold musen stille et øjeblik. Så får den anden elev to pile og ordet "byt", og navnet står stiplet dér, hvor den første elev kom fra. Slip, og de to bytter plads. Trækker du væk fra navnet igen, eller holder du musen i det grå mellemrum, flytter du bare eleven, som du plejer. Det er nyttigt, når en gruppe skal beholde sin størrelse: før skulle du flytte to elever hver for sig.'
    },
    {
        date: '2026-09-24',
        title: 'Gruppens snit: én linje pr. Balancér-regel, vises med Tags',
        type: 'feature',
        body: 'Bruger du Balancér, stod gruppens gennemsnit i overskriften på hvert gruppekort, men kun for den første Balancér-regel. Nu står snittet på sin egen linje under overskriften, med ét tal for hver kolonne, du balancerer på, fx "Karakter 7,5 · Fravær 3,2". Linjen vises og skjules sammen med elevernes tags med knappen Tags over grupperne. Elever, der er meldt fraværende, tæller ikke længere med i snittet. De står stadig på kortet, men snittet viser gruppen, som den er i dag.'
    },
    {
        date: '2026-09-24',
        title: 'En Skal sammen-aftale, der er i vejen, kan vises med ét klik — eller springes over én gang',
        type: 'feature',
        body: 'Kan en Skal sammen-aftale ikke lade sig gøre — fordi eleverne også skal undgå hinanden, fordi en Adskil-regel holder dem fra hinanden, eller fordi en låst gruppe står i vejen — står der en rød advarsel over grupperne. Den har nu to knapper. "Vis aftalen" åbner Aftaler med netop den aftale markeret, lige oven på grupperne, så du ikke skal skifte til Elevliste og lede. "Dan grupper uden aftalen" danner grupperne denne ene gang, som om aftalen ikke fandtes. Aftalen bliver liggende og gælder igen, næste gang du trykker Generér. Advarslen kommer også tilbage, hvis du havde lukket den og trykker Generér.'
    },
    {
        date: '2026-09-24',
        title: 'Skal sammen og Adskil på samme elever — nu med navne, før du trykker Generér',
        type: 'feature',
        body: 'Har to elever en Skal sammen-aftale, mens en Adskil-regel holder elever med deres værdi fra hinanden (fx to med "Formand" i en rolle-kolonne), kan begge dele ikke lade sig gøre. Før fik du det først at vide efter Generér — og uden at se hvilke elever det gjaldt. Nu står det i en advarsel over grupperne med det samme, med elevernes navne, kolonnen og værdien, så du ved, om det er aftalen eller reglen, der skal rettes. Står eleverne allerede sammen i en låst gruppe, siger den ingenting — dem rører Generér ikke.'
    },
    {
        date: '2026-09-23',
        title: 'Balancér og Ensartede på hver sin kolonne virker nu begge',
        type: 'feature',
        body: 'Havde du fx Balancér på fagligt niveau og Ensartede på fravær, byggede programmet grupperne efter den ene og ignorerede den anden helt — og skrev, at de to regler "arbejder mod hinanden". Det passede ikke: på hver sin kolonne kan de sagtens opfyldes samtidig. Nu bliver begge forsøgt, og beskeden er en rolig bemærkning i stedet for en advarsel. Kun når de to står på SAMME kolonne, er de modstridende, og så siger programmet det stadig. Tip: vil du samle elever med samme niveau (Lav/Middel/Høj), virker "Saml" bedst — Ensartede regner i tal og vejer let, når niveauet kun har tre trin.'
    },
    {
        date: '2026-09-12',
        title: 'Udskriften af grupperne har fået et roligere udseende',
        type: 'feature',
        body: 'Når du udskriver grupperne eller gemmer dem som PDF (under "Del"), ligner papiret nu et almindeligt dokument: klassens navn, dato og antal elever øverst, og grupperne adskilt af tynde streger. Emnet står under gruppens navn i stedet for i et farvet mærkat, og det hele er sort og gråt, så det også ser pænt ud fra en sort-hvid printer.'
    },
    {
        date: '2026-09-12',
        title: 'Ny "Del"-knap: hent grupperne som Excel-fil',
        type: 'feature',
        body: '"Oversigt" nede i bunden af skærmen hedder nu "Del" og åbner en lille menu. Herfra kan du stadig udskrive grupperne eller gemme dem som PDF — og nu også hente dem som en Excel-fil med én kolonne eller én række pr. gruppe, klar til at lægge på Lectio. Har du matrixgrupper, vælger du selv, om filen skal have stamgrupperne, matrixgrupperne eller begge.'
    },
    {
        date: '2026-09-09',
        title: 'Grupper henter ikke længere noget udefra — og virker nu på skoler, der blokerer eksterne sider',
        type: 'feature',
        body: 'Selve Python-motoren, der regner grupperne ud, blev hentet fra en ekstern tjeneste (jsDelivr), hver gang du åbnede værktøjet. Der gik ingen elevdata med — det var en ren download — men din IP-adresse var synlig for dem, og GDPR-siden nævnte det som den eneste undtagelse fra løftet om, at intet forlader din computer. Nu ligger motoren på dida.dk sammen med alt det andet, så din browser kontakter ingen andre end os. Det har to synlige følger: er du på en skole, hvor netværket blokerer eksterne sider, kunne Grupper slet ikke danne grupper — det virker nu. Og opstarten er lidt hurtigere, fordi filen kommer fra samme sted som resten af siden. Du skal ikke gøre noget; dine klasser og grupper er uberørte.'
    },
    {
        date: '2026-09-08',
        title: 'Du kan nu se, hvilke regler der vejer tungest',
        type: 'feature',
        body: 'Sætter du to regler på, der vil hver sin vej, afgør programmet selv hvilken der får lov. Det har det altid gjort — du kunne bare ikke se det. Under hver regel står der nu, hvor tungt den vejer: "Opdel" deler klassen op først, så de øvrige regler arbejder inde i hver del; "Klyng" og "Adskil" vejer tungt og viger kun, hvis de ikke kan gå op; "Fordel", "Balancér", "Ensartede" og "Saml" er mål, der viger for de tre andre. Det samme står i hjælpen bag spørgsmålstegnet ved Regler, som nu også nævner, at aftalerne under Elevliste vejer endnu tungere: "Skal sammen" bliver aldrig brudt, og en undgåelse viger kun, hvis intet andet er muligt.'
    },
    {
        date: '2026-09-07',
        title: 'Ryd op i de aftaler, der ikke gælder længere',
        type: 'feature',
        body: 'En undgåelse eller en "Skal sammen"-aftale bliver stående, når du sletter en af eleverne — den kan jo være det eneste sted, en beslutning om to elever står skrevet. Er der under to af aftalens elever tilbage i klassen, kommer den bare aldrig i brug igen, og den talte alligevel med i tallet ved siden af "Aftaler". Nu står der øverst i vinduet en knap, der fjerner netop dem. Aftaler, hvor der stadig er to elever tilbage, bliver stående med det slettede navn synligt — de virker jo stadig mellem de øvrige. Og linjen under en død aftale siger nu "Gælder ikke længere" i stedet for "Gør ingenting lige nu", som er det, der står ved en aftale, hvor eleverne bare er fraværende i dag.'
    },
    {
        date: '2026-09-06',
        title: 'Bestem hvilke elever der skal følges ad',
        type: 'feature',
        body: 'Markér mindst to elever i elevlisten, tryk "Lav aftale" og vælg "Skal sammen". De bliver holdt samlet, næste gang du danner stamgrupper, mens resten af gruppen gerne må skifte. Aftalen gemmes, til du fjerner den under "Aftaler". Fraværende elever springes over, og aftaler med fælles elever gælder samlet. Kan aftalen ikke passe med gruppestørrelsen, en undgåelse, Opdel eller en låst gruppe, får du besked, og de eksisterende grupper bliver stående. Matrixgrupper følger deres egne regler.'
    },
    {
        date: '2026-09-06',
        title: 'I "Kategoriser" klikker du nu værdierne i stedet for at skrive dem',
        type: 'feature',
        body: 'Når du laver en ny kolonne med "Kategoriser", skulle du før skrive værdierne selv, med kommaer imellem: "10, 12". Kommaet var altså et skilletegn — og stod der et komma inde i selve værdien, gik det galt. En karakter skrevet 7,5 blev til "7" og "5", et navn skrevet "Hansen, Bo" blev til to, og et svar som "Ja, med støtte" ligeså. Ingen af delene findes i klassen, så hele kolonnen blev til "Andet", og der stod ikke noget om hvorfor. Nu står kolonnens egne værdier som mærkater, du klikker på — så kan kommaet aldrig misforstås, og du kan heller ikke komme til at skrive en værdi forkert. En værdi, du har brugt i én regel, er slået fra i de andre, for den kan kun høre til ét sted.'
    },
    {
        date: '2026-09-03',
        title: 'Programmet prøver nu flere gange, hvis det kan betale sig',
        type: 'feature',
        body: 'Når du trykker Generér, laver programmet grupperne flere gange og beholder det bedste forsøg — og det stopper med det samme, hvis et forsøg opfylder alle dine regler fuldstændigt. Før prøvede den højst tre gange, og det betød, at du nogle gange nøjedes med en næstbedste fordeling, selv om en perfekt fandtes. Nu prøver den op til 20 gange eller i 10 sekunder, alt efter hvad der kommer først. På et rigtigt hold med 22 elever og seks regler gik det fra at ramme en perfekt fordeling i halvdelen af tilfældene til at ramme den hver gang — og ventetiden voksede kun fra 1,09 til 1,14 sekund, fordi den jo holder op i samme øjeblik den er i mål. Store hold mærker ingen forskel: dér tager ét forsøg flere sekunder, og programmet regner efter, om der overhovedet er tid til et forsøg mere, før det går i gang med det. Målt på 250 elever: 9,1 sekund før, 9,0 sekund nu.'
    },
    {
        date: '2026-09-03',
        title: 'Regel-vinduet viser nu, hvilken regel der giver efter',
        type: 'feature',
        body: 'Har du flere regler af samme slags — fx fem "Fordel"-regler — kan de sjældent alle gå op på én gang, og så er der én af dem, der må vige. Det har altid været den nederste i listen, men det kunne man ikke se. Nu står der et nummer ud for hver regel, og den nederste er markeret med gult: det er den, programmet ofrer først. Vil du hellere have en anden regel til at vige, trækker du bare i håndtaget og bytter om. Numrene dukker kun op, når rækkefølgen faktisk betyder noget. Bruger du "Balancér", "Ensartede", "Saml" eller "Opdel", vejer programmet nemlig alle regler samtidig — og så er rækkefølgen ligegyldig. Det er efterprøvet: med den slags regel giver det præcis samme grupper, uanset hvordan du sorterer listen, så der ville numrene bare love dig en styring, du ikke har.'
    },
    {
        date: '2026-09-03',
        title: 'Beskederne skubber ikke længere grupperne ned',
        type: 'feature',
        body: 'Når programmet havde en bemærkning til dig — fx at 4 grupper og 3 emner ikke går op — stod den som et bredt felt over gruppekortene og skubbede dem ned. Og jo flere bemærkninger, jo mindre plads var der til det, du faktisk ville se på. Nu står de dér, hvor de hører hjemme: handler beskeden om antallet af grupper, får selve talfeltet i båndet en gul ring og et lille ⓘ, du kan trykke på for at læse den. Det koster ingen plads i resultatet — og teksten står nu lige ved siden af det tal, du skulle ændre. Beskeden "Du har låst N grupper" er helt væk, for hængelåsen står jo allerede på kortene. Tilbage over grupperne står kun det, der betyder, at noget faktisk er galt: at dine regler ikke kan opfyldes, eller at eleverne står uden navn på kortene. Grupperne bliver altså kun skubbet ned, når der er en grund til det.'
    },
    {
        date: '2026-09-03',
        title: 'Se gruppedannelsen ske — trin for trin',
        type: 'feature',
        body: 'Der er kommet en ny knap i værktøjslinjen nederst, ved siden af den, der viser tidligere kørsler. Efter en gruppedannelse kan du trykke "Se kørslen" og se hele forløbet spille sig selv igennem i dine egne gruppekort. Den begynder fra ingenting: gruppekortene dukker op ét ad gangen, efterhånden som eleverne bliver delt ud, og bagefter kan du se programmet bytte rundt på dem, indtil det ikke kan gøre det bedre. De to elever, der lige har byttet plads, lyser op, og der står hvilken regel programmet var i gang med — fx "under Fordel på Køn". Du bestemmer selv farten (skriv et tal i millisekunder), kan sætte på pause, spole frem og tilbage, starte helt forfra og hoppe til slut. Det bedste ved det: næsten halvdelen af byttene er programmet, der med vilje gør fordelingen DÅRLIGERE et øjeblik for at slippe ud af en blindgyde — de bytter har deres egen farve, så man kan se det ske. Har programmet kørt flere forsøg, kan du vælge mellem dem og se, hvilket der vandt. Det virker både for almindelige grupper og for matrix, og du skal ikke slå noget til på forhånd — hver kørsel bliver optaget af sig selv og tager under to procent længere tid af det. Dine grupper bliver ikke rørt: mens du ser med, kan du ikke komme til at flytte noget, og når du lukker afspilleren, står de præcis, som de gjorde. Optagelsen gemmes ikke — genindlæser du siden, er den væk, og så skal du generere igen for at se den.'
    },
    {
        date: '2026-09-02',
        title: 'Nu står der hvorfor, når "Fordel" ikke kan gå helt op',
        type: 'feature',
        body: 'Har du en "Fordel"-regel på fx køn, og din klasse ikke er delt nogenlunde midt over, kan nogle grupper simpelthen ikke undgå at få et flertal. Det så du på kortene uden at kunne vide, om det var programmet eller din klasse. Nu står regnestykket der, med dine egne tal: "Fordel på Køn kan ikke gå helt op: 21 elever har værdien D, og der er kun plads til 16 (højst 2-3 pr. gruppe). 5 elever kan derfor ikke undgå at sidde i en gruppe, hvor D er i overtal." Beskeden kommer sammen med de andre bemærkninger efter en gruppedannelse, og den kommer kun, når det gælder mere end en enkelt gruppe — ellers ville den stå der næsten hver gang. Tallet er efterprøvet: siger den 5, er der 5 grupper med overtal. Og grupperne er stadig de bedst mulige — der er ikke noget, hverken du eller programmet kan gøre ved, at klassen ser ud, som den gør.'
    },
    {
        date: '2026-09-02',
        title: 'Gruppedannelsen er blevet omkring en tredjedel hurtigere',
        type: 'feature',
        body: 'Bruger du "Balancér", "Ensartede", "Saml" eller "Opdel", leder programmet efter den bedste fordeling ved at prøve elever af mod hinanden, par for par — og det er dét, ventetiden går med. Den søgning laver nu det samme arbejde med færre opslag undervejs. Målt på et sammenlagt hold på 250 elever: 14 sekunder før, 9 sekunder nu. På 120 elever: 4 sekunder før, 3 nu. Grupperne bliver de SAMME som før — det er ikke en anden fordeling, bare den samme, hurtigere. Det er efterprøvet på 240 forskellige klasser og regelsæt, hvor hver eneste gruppe skulle være elev for elev identisk.'
    },
    {
        date: '2026-08-27',
        title: 'Du bestemmer selv, hvilken rækkefølge kolonnerne står i',
        type: 'feature',
        body: 'Kom regnearket med "Navn" som fjerde kolonne, måtte du hidtil leve med det. Tryk nu "Flyt" i værktøjslinjen over elevlisten, og skub kolonnerne op og ned, til de står som du vil have dem — med musen eller med piletasterne. Rækkefølgen bliver gemt, og den følger med, når du eksporterer til Excel. Fortryd-knappen (Ctrl+Z) tager flytningen tilbage, hvis du fortryder. Dine regler, dine skjulte kolonner og dine rangeringer er upåvirkede: de kender kolonnen på dens navn, ikke på hvor den står.'
    },
    {
        date: '2026-08-27',
        title: 'Du kan hente en gruppeopdeling tilbage — fra en liste eller fra en kolonne',
        type: 'feature',
        body: 'Skal klassen sidde som sidste uge, behøver du ikke sætte grupperne op i hånden. Tryk "Gendan" i værktøjslinjen over grupperne, og hent opdelingen tilbage på to måder: lim den liste ind, du kopierede dengang (den med "Gruppe 1" og navnene under), eller peg på en kolonne du har gemt med "Gem som kolonne" — fx "Vismandsgrupper". Før noget ændrer sig, viser programmet hvad der vil ske: hvor mange grupper der kommer, hvem der bliver markeret fraværende (alle dem der ikke står på listen), og hvem det ikke kunne finde. Er et navn stavet lidt forkert eller mangler et mellemnavn, foreslår programmet den elev det nok er, og du siger ja eller nej. Er eleven slet ikke i klassen, kan du tilføje hende med det samme. Hedder to elever det samme, gætter programmet aldrig — du vælger. Fortryd-knappen (Ctrl+Z) tager elevlisten tilbage, og den gamle opdeling ligger i "Tidligere kørsler".'
    },
    {
        date: '2026-08-24',
        title: 'Du kan nu give en tekstkolonne en rækkefølge',
        type: 'feature',
        body: 'Har du en kolonne med niveauer skrevet som ord — "Lav", "Middel", "Høj" — kunne reglerne "Ensartede" og "Balancér" ikke bruge den: de regner med tal. Nu kan du fortælle programmet rækkefølgen. Tryk "Ranger" i Elevliste, eller brug knappen i selve advarslen, sæt værdierne i den rigtige orden og gem. Så virker de tre regler på kolonnen — og "Saml" bliver klogere af det: den lægger hellere Lav og Middel sammen end Lav og Høj, fordi den nu ved hvad der ligger tæt på hinanden. Du behøver altså ikke længere skrive niveauet om til tal. Elever med en værdi, du ikke har taget med i rækkefølgen, placeres frit, og det får du besked om.'
    },
    {
        date: '2026-08-23',
        title: 'Excel-filen viser hvem der endte i hvilken gruppe',
        type: 'feature',
        body: 'Eksporterer du en klasse som Excel-fil, får du nu to ekstra kolonner: "Stamgruppe" og "Matrixgruppe" — med emnet i parentes, hvis gruppen har et. Før indeholdt filen kun klasselisten, som den kom ind, så selve gruppedannelsen skulle skrives af i hånden. Kolonnerne kommer kun med, når du faktisk har dannet grupper, og hedder du selv en kolonne det samme, får vores et andet navn, så dine egne tal er i fred.'
    },
    {
        date: '2026-08-23',
        title: 'Datoen står på den udskrevne gruppeoversigt',
        type: 'feature',
        body: 'Klikker du "Oversigt" og printer, står dagens dato nu under klassens navn. To udskrifter fra samme klasse lignede ellers hinanden til forveksling, når de lå i mappen en uge senere.'
    },
    {
        date: '2026-08-21',
        title: 'Matrixen siger til, når stamgrupperne er ændret under den',
        type: 'feature',
        body: 'Matrixgrupper dannes på tværs af stamgrupperne — én elev fra hver. Flyttede du bagefter en elev i stamgrupperne, blev matrixen stående som den var, og var nu skæv: to elever fra samme stamgruppe i én matrixgruppe, og en anden stamgruppe uden nogen. Nu står der en advarsel øverst i Matrix-visningen med knappen "Dan matrixen igen". Vi danner den ikke om af os selv — har du rettet i matrixen i hånden, skal ét flyttet navn ikke rive det ned. Bemærk at en ny matrix kan ændre både sammensætningen OG antallet af matrixgrupper. At låse en stamgruppe tæller ikke som en ændring; det flytter jo ingen.'
    },
    {
        date: '2026-08-19',
        title: 'Du kan gå tilbage til en tidligere gruppedannelse',
        type: 'feature',
        body: 'Trykkede du Generér igen og fortrød, var den forrige fordeling væk — medmindre du havde husket at gemme den først. Nu ligger de seneste fem gruppedannelser og venter bag urskive-knappen i bunden af skærmen. Peg på et tal, og gruppekortene viser med det samme, hvordan DEN fordeling så ud — der bliver ikke ændret noget, før du klikker. Har du ændret reglerne siden, bliver du spurgt, om de fra dengang også skal med; er der intet ændret, hentes kørslen bare. Den fordeling du forlader, bliver lagt øverst i listen, så du altid kan komme frem igen. Kørslerne findes kun så længe programmet er åbent — skal en gruppedannelse gemmes til i morgen, er det stadig "Gem" og Historik-fanen, du skal bruge.'
    },
    {
        date: '2026-08-16',
        title: 'Du kan stoppe en gruppedannelse undervejs',
        type: 'feature',
        body: 'Har du et stort hold og en af de tunge regler, kan det tage flere minutter at danne grupperne — og indtil nu var der ingen vej ud, hvis du kom til at trykke Generér med en forkert indstilling. Nu står der en "Stop"-knap under snurrehjulet. Trykker du på den, holder programmet op med at regne, og de grupper du havde i forvejen, står helt uændrede.'
    },
    {
        date: '2026-08-16',
        title: 'Programmet fryser ikke længere, mens grupperne dannes',
        type: 'feature',
        body: 'Tidligere stod hele skærmen stille, mens grupperne blev regnet ud — knapperne reagerede ikke, og ved et stort hold kunne det vare flere minutter, hvor det lignede at programmet var gået ned. Nu foregår udregningen ved siden af, så du kan bladre videre i elevlisten eller skifte fane imens. Grupperne bliver præcis de samme.'
    },
    {
        date: '2026-08-16',
        title: 'Flyt elever uden at trække — også på tavlen og iPad\'en',
        type: 'feature',
        body: 'Indtil nu kunne du kun flytte en elev fra én gruppe til en anden ved at trække hende med musen — og det virker slet ikke på en tavle-pc, en iPad eller med tastaturet. Nu kan du klikke (eller trykke) på eleven: hun bliver markeret, og hvert af de andre gruppekort får en knap der hedder "Flyt Anna hertil". Tryk på den, og hun er flyttet. Fortryd med Esc eller ved at klikke på hende igen. Træk-og-slip virker præcis som før — det er en ekstra vej, ikke en erstatning.'
    },
    {
        date: '2026-08-16',
        title: 'Store hold dannes hurtigere — og du får besked, når det tager tid',
        type: 'feature',
        body: 'Bruger du "Balancér", "Ensartede", "Saml" eller "Opdel", regner programmet nu opgaven igennem cirka dobbelt så hurtigt som før. Grupperne bliver præcis de samme — det er kun ventetiden der er kortere. Har du samlet flere klasser til ét stort hold, får du desuden en besked inden gruppedannelsen går i gang, så du ved at det tager et stykke tid uden at der er noget galt.'
    },
    {
        date: '2026-08-16',
        title: 'Du får besked, før browserens lagerplads løber tør',
        type: 'feature',
        body: 'Alt om dine klasser ligger i browseren — der er ingen kopi andre steder. Før hørte du først om fuld lagerplads i det øjeblik, noget ikke kunne gemmes, og så var netop den ændring tabt. Nu kommer beskeden allerede, når der er en femtedel tilbage, sammen med hvad du kan gøre: gem en backup under Filer & Backup, og slet så en gammel klasse eller ryd historikken.'
    },
    {
        date: '2026-08-14',
        title: 'Du kan nu ændre rækkefølgen på dine regler',
        type: 'feature',
        body: 'Rækkefølgen har hele tiden haft betydning, men der var ingen måde at ændre den på. Nu har hver regel et greb, du kan trække i — og pile op og ned på grebet, så det også virker på tavle og telefon. Under listen står der, om rækkefølgen betyder noget for netop dine regler: bruger du kun Fordel, Adskil og Klyng, vinder den øverste ved konflikt.'
    },
    {
        date: '2026-08-11',
        title: 'Du skal ikke længere vælge en ID-kolonne — kun hvad der skal vises',
        type: 'feature',
        body: 'Før skulle du udpege en kolonne som elevernes "ID", og den skulle helst være udfyldt og forskellig for alle. Nu giver programmet selv hver elev et usynligt nummer, og du vælger i stedet bare, hvad der skal stå på gruppekortene — typisk "Navn". Menuen hedder derfor "Vis:" i stedet for "ID:". Du kan skifte visning når som helst, uden at grupperne laves om.'
    },
    {
        date: '2026-06-29',
        title: 'Ny regel: Adskil',
        type: 'feature',
        body: 'I menuen med reglerne kan du vælge Adskil. Vælg en kolonne og en værdi (fx Niveau = C), så kommer højst én af de elever i hver gruppe. Vil du holde bestemte elever fra hinanden, så brug aftalen Undgå hinanden.'
    },
    {
        date: '2026-05-07',
        title: 'Træk en fil ind for at importere den',
        type: 'feature',
        body: 'Under Import & backup kan du trække en Excel- eller CSV-fil fra skrivebordet ind i boksen "Klik eller træk filer her". Boksen lyser op, når den er klar til at tage imod filen.'
    },
    {
        date: '2026-05-05',
        title: 'Gem matrixgrupperne i elevlisten',
        type: 'feature',
        body: 'Med Gem som kolonne kan du også gemme matrixgrupperne, ikke kun stamgrupperne. Hver elev får sin matrixgruppe i en ny kolonne i elevlisten. Det er praktisk, når du vil udskrive en oversigt eller hente den som Excel-fil.'
    },
    {
        date: '2026-04-30',
        title: 'Indsæt klasselisten direkte fra Lectio',
        type: 'feature',
        body: 'Kopiér en elevliste i Lectio, og sæt den ind under Import & backup. Holdet efter hvert navn fjernes af sig selv, så kun navnene kommer med.'
    },
    {
        date: '2026-04-27',
        title: 'Emner for hele klassen',
        type: 'feature',
        body: 'Du kan give klassen en liste med emner (fx Liberalisme, Konservatisme og Socialisme). Når du danner grupper, fordeles emnerne på grupperne, og du får besked, hvis antallet af grupper ikke passer med emnerne.'
    }
];
