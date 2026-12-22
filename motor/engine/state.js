// Tilstanden under søgningen: hvem er i hvilken gruppe, og hvad koster det
// på hvert trin i rangordenen.
//
// Alt, der ændrer grupperne, går gennem to funktioner:
//   tryMoves(moves)    – hvad ville det ændre? (gør det, læser, gør det om igen)
//   commitMoves(moves) – gør det.
// Et bytte af to enkelte elever prøves oftest af alt, så det har sin egen,
// hurtigere vej: trySwap(s, t) flytter ingen, men spørger hver regel, hvad
// de to gruppers tal ville blive (modulernes after). Den giver det samme som
// tryMoves([s, t's gruppe, t, s's gruppe]).
// moves er en flad liste [elev, tilGruppe, elev, tilGruppe, …]; gruppe −1
// betyder "ud af alle grupper". En bytning er to flytninger.

export class State {
  constructor(task, layout, model) {
    this.task = task;
    this.model = model;
    this.n = task.n;
    this.G = model.G;
    this.modules = model.modules;
    this.weights = this.modules.map((m) => m.weight);
    this.levelCount = model.levels.length;
    // De tunge trin er hele tal; målene og Saml er kommatal.
    this.integerLevel = model.levels.map((l) => l.kind !== 'goals' && l.kind !== 'collect');
    this.groupOf = new Int32Array(this.n).fill(-1);
    this.members = Array.from({ length: this.G }, () => []);
    this.pos = new Int32Array(this.n);
    this.size = model.size;
    this.size.fill(0);
    this.contrib = this.modules.map(() => new Float64Array(this.G));
    this.totals = new Float64Array(this.levelCount);
    this.delta = new Float64Array(this.levelCount);
    this.dirty = [];
    this.isDirty = new Uint8Array(this.G);
    this.settlers = this.modules.filter((m) => m.settle);
    // Er målene opfyldt? (goalUnmet i rules.js, 545.) Pr. mål og pulje tælles
    // de røde grupper, og for Fordel også dem uden for det retfærdige antal.
    // Under opbygningen tæller det ikke med (watching = false): en halvfuld
    // gruppe er næsten altid rød. watchGoals() slår det til.
    this.gates = model.gates || [];
    this.watching = false;
    this.watchCount = this.gates.length;
    this.groupPool = model.groupPool || new Int32Array(this.G);
    this.P = 1 + this.groupPool.reduce((a, b) => Math.max(a, b), 0);
    this.redGroups = this.gates.map(() => new Int32Array(this.P));
    this.unevenGroups = this.gates.map(() => new Int32Array(this.P));
    this.nextG = new Float64Array(this.modules.length); // brugt af trySwap
    this.nextH = new Float64Array(this.modules.length);
    this.undo = [];
    this.evaluations = 0; // arbejdstæller (bruges som budget i stedet for tid)
    this.lastRule = null;
  }

  // Flytter én elev uden at regne på det.
  raw(s, to) {
    const from = this.groupOf[s];
    if (from === to) return;
    const mods = this.modules;
    if (from >= 0) {
      for (let i = 0; i < mods.length; i++) mods[i].remove(s, from);
      const list = this.members[from];
      const at = this.pos[s];
      const last = list[list.length - 1];
      list[at] = last;
      this.pos[last] = at;
      list.pop();
      this.size[from]--;
      this.markDirty(from);
    }
    this.groupOf[s] = to;
    if (to >= 0) {
      this.pos[s] = this.members[to].length;
      this.members[to].push(s);
      this.size[to]++;
      for (let i = 0; i < mods.length; i++) mods[i].add(s, to);
      this.markDirty(to);
    }
  }

  markDirty(g) {
    if (!this.isDirty[g]) {
      this.isDirty[g] = 1;
      this.dirty.push(g);
    }
  }

  // Grupperne er bygget: herfra tæller det, om målene er opfyldt.
  // count: kun de øverste count mål. De andre er slået helt fra, også i den
  // vægtede sum (stagedStart i search.js).
  watchGoals(count = this.gates.length) {
    this.watching = true;
    this.watchCount = count;
    const off = new Set(this.gates.slice(count).map((gate) => gate.rule));
    const goals = this.model.levels.findIndex((l) => l.kind === 'goals');
    this.modules.forEach((m, i) => {
      if (m.level === goals) m.weight = off.has(m.rule) ? 0 : this.weights[i];
    });
    this.recompute();
  }

  // Lægger ændringen i mål k's trin til delta, når puljen p får red flere røde
  // og uneven flere skæve grupper (kan være negative).
  addGoalChange(k, p, red, uneven, delta) {
    if ((red === 0 && uneven === 0) || k >= this.watchCount) return;
    const gate = this.gates[k];
    const isFordel = gate.uneven >= 0;
    const r = this.redGroups[k][p];
    const u = this.unevenGroups[k][p];
    const before = r > 0 && (!isFordel || u > 0) ? 1 : 0;
    const after = r + red > 0 && (!isFordel || u + uneven > 0) ? 1 : 0;
    delta[gate.level] += after - before;
  }

  // Det samme for alle de rørte grupper, efter at eleverne ER flyttet.
  // commit: tællerne opdateres også.
  goalsAfterMoves(delta, commit) {
    if (!this.watching) return;
    const mods = this.modules;
    this.gates.forEach((gate, k) => {
      const redBefore = this.contrib[gate.bad];
      for (let p = 0; p < this.P; p++) {
        let red = 0;
        let uneven = 0;
        for (const g of this.dirty) {
          if (this.groupPool[g] !== p) continue;
          red += (mods[gate.bad].value(g) > gate.limit ? 1 : 0) - (redBefore[g] > gate.limit ? 1 : 0);
          if (gate.uneven >= 0) uneven += (mods[gate.uneven].value(g) > 0.5 ? 1 : 0) - (this.contrib[gate.uneven][g] > 0.5 ? 1 : 0);
        }
        this.addGoalChange(k, p, red, uneven, delta);
        if (commit) {
          this.redGroups[k][p] += red;
          this.unevenGroups[k][p] += uneven;
        }
      }
    });
  }

  // Ændringen pr. trin, hvis moves blev gjort. Svaret ligger i this.delta
  // (overskrives ved næste kald).
  tryMoves(moves) {
    this.evaluations++;
    const undo = this.undo;
    undo.length = 0;
    for (let i = 0; i < moves.length; i += 2) {
      undo.push(moves[i], this.groupOf[moves[i]]);
      this.raw(moves[i], moves[i + 1]);
    }
    const delta = this.delta;
    delta.fill(0);
    const mods = this.modules;
    for (const g of this.dirty) {
      for (let m = 0; m < mods.length; m++) {
        const d = mods[m].value(g) - this.contrib[m][g];
        if (d !== 0) delta[mods[m].level] += mods[m].weight * d;
      }
    }
    this.goalsAfterMoves(delta, false);
    for (let i = undo.length - 2; i >= 0; i -= 2) this.raw(undo[i], undo[i + 1]);
    for (const g of this.dirty) {
      this.isDirty[g] = 0;
      for (const m of this.settlers) m.settle(g, false, 0);
    }
    this.dirty.length = 0;
    return delta;
  }

  // Ændringen pr. trin, hvis elev s og elev t (i hver sin gruppe) byttede
  // plads. Ingen flyttes. Svaret ligger i this.delta, som ved tryMoves.
  trySwap(s, t) {
    this.evaluations++;
    const g = this.groupOf[s];
    const h = this.groupOf[t];
    const delta = this.delta;
    delta.fill(0);
    const mods = this.modules;
    const contrib = this.contrib;
    for (let m = 0; m < mods.length; m++) {
      const mod = mods[m];
      const vg = mod.after(g, s, t);
      const vh = mod.after(h, t, s);
      this.nextG[m] = vg;
      this.nextH[m] = vh;
      const d = vg - contrib[m][g] + (vh - contrib[m][h]);
      if (d !== 0) delta[mod.level] += mod.weight * d;
    }
    if (this.watching) {
      const p = this.groupPool[g];
      for (let k = 0; k < this.gates.length; k++) {
        const { bad, limit, uneven } = this.gates[k];
        const red = (this.nextG[bad] > limit ? 1 : 0) + (this.nextH[bad] > limit ? 1 : 0)
          - (contrib[bad][g] > limit ? 1 : 0) - (contrib[bad][h] > limit ? 1 : 0);
        const skew = uneven < 0 ? 0 : (this.nextG[uneven] > 0.5 ? 1 : 0) + (this.nextH[uneven] > 0.5 ? 1 : 0)
          - (contrib[uneven][g] > 0.5 ? 1 : 0) - (contrib[uneven][h] > 0.5 ? 1 : 0);
        this.addGoalChange(k, p, red, skew, delta);
      }
    }
    return delta;
  }

  // Sætter elev s sidst i sin gruppes liste (bytter plads med den sidste).
  // Det er præcis, hvad den gamle vej (tryMoves: ud og ind igen) gjorde ved
  // rækkefølgen. Søgningen går gruppernes lister igennem forfra, så med samme
  // rækkefølge giver den hurtige vej de samme svar som før, bytte for bytte.
  moveLast(s) {
    const list = this.members[this.groupOf[s]];
    const at = this.pos[s];
    const end = list.length - 1;
    if (at === end) return;
    const last = list[end];
    list[at] = last;
    this.pos[last] = at;
    list[end] = s;
    this.pos[s] = end;
  }

  // Gør moves og opdaterer tallene. Giver ændringen pr. trin (en kopi) og
  // sætter lastRule til den regel, der blev mest bedre på det afgørende trin.
  commitMoves(moves) {
    for (let i = 0; i < moves.length; i += 2) this.raw(moves[i], moves[i + 1]);
    const delta = new Float64Array(this.levelCount);
    const mods = this.modules;
    let decisive = -1;
    const perModule = new Float64Array(mods.length);
    this.goalsAfterMoves(delta, true);
    for (const g of this.dirty) {
      for (let m = 0; m < mods.length; m++) {
        const v = mods[m].value(g);
        const d = v - this.contrib[m][g];
        if (d !== 0) {
          delta[mods[m].level] += mods[m].weight * d;
          perModule[m] += mods[m].weight * d;
          this.contrib[m][g] = v;
        }
        if (mods[m].settle) mods[m].settle(g, true, v);
      }
      this.isDirty[g] = 0;
    }
    this.dirty.length = 0;
    for (let l = 0; l < this.levelCount; l++) {
      this.totals[l] += delta[l];
      if (decisive === -1 && this.isChange(delta[l])) decisive = l;
    }
    this.lastRule = null;
    if (decisive >= 0) {
      let bestM = -1;
      for (let m = 0; m < mods.length; m++) {
        if (mods[m].level !== decisive) continue;
        if (bestM === -1 || perModule[m] < perModule[bestM]) bestM = m;
      }
      if (bestM >= 0) this.lastRule = mods[bestM].rule;
      const gate = this.gates.find((x) => x.level === decisive);
      if (gate) this.lastRule = gate.rule;
    }
    return delta;
  }

  isChange(x) {
    return x > 1e-9 || x < -1e-9;
  }

  // Sammenligner en ændring med "ingen ændring": −1 bedre, 0 lige, 1 værre.
  sign(delta) {
    for (let l = 0; l < this.levelCount; l++) {
      const x = delta[l];
      if (this.integerLevel[l]) {
        if (x < -0.5) return -1;
        if (x > 0.5) return 1;
      } else {
        if (x < -1e-9) return -1;
        if (x > 1e-9) return 1;
      }
    }
    return 0;
  }

  // Sammenligner to ændringer: negativ, hvis a er bedst.
  compare(a, b) {
    for (let l = 0; l < this.levelCount; l++) {
      const x = a[l] - b[l];
      if (this.integerLevel[l]) {
        if (x < -0.5) return -1;
        if (x > 0.5) return 1;
      } else {
        if (x < -1e-9) return -1;
        if (x > 1e-9) return 1;
      }
    }
    return 0;
  }

  // Regner alle tal forfra (efter en opbygning eller for at fjerne små
  // regnefejl i kommatallene).
  recompute() {
    this.totals.fill(0);
    const mods = this.modules;
    for (let g = 0; g < this.G; g++) {
      for (let m = 0; m < mods.length; m++) {
        const v = mods[m].value(g);
        this.contrib[m][g] = v;
        this.totals[mods[m].level] += mods[m].weight * v;
        if (mods[m].settle) mods[m].settle(g, true, v);
      }
      this.isDirty[g] = 0;
    }
    this.dirty.length = 0;
    this.gates.forEach((gate, k) => {
      const red = this.redGroups[k].fill(0);
      const uneven = this.unevenGroups[k].fill(0);
      for (let g = 0; g < this.G; g++) {
        if (this.contrib[gate.bad][g] > gate.limit) red[this.groupPool[g]]++;
        if (gate.uneven >= 0 && this.contrib[gate.uneven][g] > 0.5) uneven[this.groupPool[g]]++;
      }
      if (!this.watching || k >= this.watchCount) return;
      for (let p = 0; p < this.P; p++) if (red[p] > 0 && (gate.uneven < 0 || uneven[p] > 0)) this.totals[gate.level]++;
    });
  }

  groupsAsLists() {
    return this.members.map((list) => list.slice());
  }
}
