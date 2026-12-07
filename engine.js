// Engine trò chơi Bom Nước — dùng chung cho server (Node) và trình duyệt (chơi với máy).
(function (root) {
  'use strict';
  const W = 10, H = 10;
  const DIRS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
  const DIR_NAMES = ['up', 'down', 'left', 'right'];
  const OPP = { up: 'down', down: 'up', left: 'right', right: 'left' };
  const CFG = {
    bombTime: 3,        // bom nổ sau 3 giây
    shieldTime: 3,      // khiên tồn tại 3 giây
    shieldCd: 10,       // hồi chiêu khiên
    wallCd: 5,          // hồi chiêu đặt chướng ngại
    downTime: 10,       // 10 giây trọng thương trước khi chết
    maxHp: 100,
    shieldDmg: 0.1,     // bom chạm khiên: -10% máu tối đa
    baseSpeed: 3.2,     // ô / giây
    speedStep: 0.55,
    maxSpeedLv: 5,
    baseRange: 1,       // dấu cộng dài 3 ô => mỗi nhánh 1 ô
    maxRange: 7,
    baseBombs: 1,
    maxBombs: 6,
    blockDensity: 0.62,
    dropBlock: 0.4,     // 40% rơi vật phẩm từ chướng ngại có sẵn
    dropWall: 0.1,      // 10% từ chướng ngại người chơi đặt
    healAmt: 0.35,
    reviveHp: 0.5,
    flameTime: 0.55,
    maxRevives: 3,
  };
  const ITEM_TYPES = [['revive', 14], ['range', 24], ['speed', 20], ['bomb', 24], ['heal', 18]];
  const COLORS = ['#ff5d73', '#4da3ff', '#ffc93f', '#4fd27a'];
  const SOLO_SPAWNS = [[0, 0], [9, 9], [9, 0], [0, 9]];
  const DUO_SPAWNS = [[[0, 0], [0, 9]], [[9, 9], [9, 0]]];

  const key = (x, y) => y * W + x;
  const inB = (x, y) => x >= 0 && y >= 0 && x < W && y < H;

  function randItem() {
    const total = ITEM_TYPES.reduce((s, it) => s + it[1], 0);
    let r = Math.random() * total;
    for (const [t, w] of ITEM_TYPES) { if ((r -= w) < 0) return t; }
    return 'bomb';
  }

  class Game {
    // opts: { mode: 'solo'|'duo', players: [{id, name, team, bot}] }
    constructor(opts) {
      this.mode = opts.mode || 'solo';
      this.time = 0;
      this.over = false;
      this.result = null;
      this.events = [];
      this.nextId = 1;
      this.grid = new Array(W * H).fill(0); // 0 trống, 1 chướng ngại có sẵn, 2 chướng ngại người chơi đặt
      this.bombs = [];
      this.flames = [];
      this.items = [];
      this.players = [];
      const teamCount = {};
      opts.players.forEach((pp, i) => {
        let sp;
        if (this.mode === 'duo') {
          const t = pp.team === 1 ? 1 : 0;
          const n = teamCount[t] = (teamCount[t] || 0);
          teamCount[t]++;
          sp = DUO_SPAWNS[t][n % 2];
        } else sp = SOLO_SPAWNS[i % 4];
        this.players.push({
          id: pp.id, name: pp.name, team: this.mode === 'duo' ? (pp.team === 1 ? 1 : 0) : i,
          bot: !!pp.bot, color: pp.color || COLORS[i % 4],
          cx: sp[0], cy: sp[1], dir: null, prog: 0, facing: sp[1] === 0 ? 'down' : 'up',
          hp: CFG.maxHp, maxHp: CFG.maxHp, state: 'alive', downT: 0,
          shieldT: 0, shieldCd: 0, wallCd: 0,
          bombsMax: CFG.baseBombs, range: CFG.baseRange, speedLv: 0, revives: 0,
          input: { dir: null }, actions: [], ai: { think: Math.random() * 0.3 },
        });
      });
      this.startTeams = new Set(this.players.map(p => p.team)).size;
      this.genMap();
    }

    genMap() {
      const spawns = this.players.map(p => [p.cx, p.cy]);
      const allSp = this.mode === 'duo' ? DUO_SPAWNS.flat() : SOLO_SPAWNS;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        let safe = false;
        for (const [sx, sy] of allSp.concat(spawns)) {
          const dx = Math.abs(sx - x), dy = Math.abs(sy - y);
          if (dx + dy <= 1 || (dx + dy === 2 && (dx === 0 || dy === 0))) safe = true;
        }
        if (!safe && Math.random() < CFG.blockDensity) this.grid[key(x, y)] = 1;
      }
    }

    // ---------- API ----------
    player(id) { return this.players.find(p => p.id === id); }
    setInput(id, dir) { const p = this.player(id); if (p) p.input.dir = DIRS[dir] ? dir : null; }
    pushAction(id, a) { const p = this.player(id); if (p && p.actions.length < 6) p.actions.push(a); }

    cellOf(p) {
      if (p.dir && p.prog >= 0.5) { const d = DIRS[p.dir]; return [p.cx + d[0], p.cy + d[1]]; }
      return [p.cx, p.cy];
    }
    bombAt(x, y) { return this.bombs.find(b => b.x === x && b.y === y); }
    canEnter(x, y) { return inB(x, y) && this.grid[key(x, y)] === 0 && !this.bombAt(x, y); }
    emit(type, data) { this.events.push(Object.assign({ type }, data)); }

    // ---------- Vòng lặp ----------
    tick(dt) {
      this.events = [];
      if (this.over) return;
      this.time += dt;
      for (const p of this.players) if (p.bot && p.state !== 'dead') AI.think(this, p, dt);

      for (const p of this.players) {
        const acts = p.actions; p.actions = [];
        for (const a of acts) {
          if (p.state === 'alive') {
            if (a === 'bomb') this.placeBomb(p);
            else if (a === 'shield') this.useShield(p);
            else if (a === 'wall') this.placeWall(p);
          } else if (p.state === 'downed' && a === 'revive' && p.revives > 0) {
            p.revives--; this.revive(p, 'self');
          }
        }
        if (p.state === 'alive') this.move(p, dt);
        p.shieldT = Math.max(0, p.shieldT - dt);
        p.shieldCd = Math.max(0, p.shieldCd - dt);
        p.wallCd = Math.max(0, p.wallCd - dt);
      }

      // Bom
      for (const b of this.bombs) b.t -= dt;
      const ready = this.bombs.filter(b => b.t <= 0);
      if (ready.length) this.explode(ready);

      for (const f of this.flames) f.t -= dt;
      this.flames = this.flames.filter(f => f.t > 0);

      // Nhặt vật phẩm, cứu đồng đội, đếm ngược trọng thương
      for (const p of this.players) {
        if (p.state === 'alive') {
          const [x, y] = this.cellOf(p);
          const i = this.items.findIndex(it => it.x === x && it.y === y);
          if (i >= 0) { this.applyItem(p, this.items[i].type); this.items.splice(i, 1); }
        }
      }
      for (const d of this.players) {
        if (d.state !== 'downed') continue;
        const [dx, dy] = this.cellOf(d);
        const saver = this.players.find(o => o !== d && o.state === 'alive' && o.team === d.team &&
          this.cellOf(o)[0] === dx && this.cellOf(o)[1] === dy);
        if (saver) { this.revive(d, 'ally', saver); continue; }
        d.downT -= dt;
        if (d.downT <= 0) { d.state = 'dead'; d.downT = 0; this.emit('dead', { id: d.id }); }
      }
      this.checkEnd();
    }

    move(p, dt) {
      const speed = CFG.baseSpeed + p.speedLv * CFG.speedStep;
      const step = speed * dt;
      const want = p.input.dir;
      if (want) p.facing = want;
      if (p.dir) {
        if (want && want === OPP[p.dir]) {
          const d = DIRS[p.dir];
          p.cx += d[0]; p.cy += d[1]; p.dir = want; p.prog = 1 - p.prog;
        }
        p.prog += step;
        if (p.prog >= 1) {
          const d = DIRS[p.dir];
          p.cx += d[0]; p.cy += d[1];
          const left = Math.min(p.prog - 1, 0.5);
          p.dir = null; p.prog = 0;
          if (want) {
            const w = DIRS[want];
            if (this.canEnter(p.cx + w[0], p.cy + w[1])) { p.dir = want; p.prog = left; }
          }
        }
      } else if (want) {
        const w = DIRS[want];
        if (this.canEnter(p.cx + w[0], p.cy + w[1])) { p.dir = want; p.prog = step; }
      }
    }

    placeBomb(p) {
      const [x, y] = this.cellOf(p);
      const mine = this.bombs.filter(b => b.owner === p.id).length;
      if (mine >= p.bombsMax || this.bombAt(x, y) || this.grid[key(x, y)] !== 0) return false;
      this.bombs.push({ id: this.nextId++, x, y, owner: p.id, team: p.team, t: CFG.bombTime, range: p.range });
      this.emit('bomb', { x, y });
      return true;
    }

    useShield(p) {
      if (p.shieldCd > 0) return false;
      p.shieldT = CFG.shieldTime; p.shieldCd = CFG.shieldCd;
      this.emit('shield', { id: p.id });
      return true;
    }

    wallTarget(p) {
      const [x, y] = this.cellOf(p);
      const d = DIRS[p.facing];
      return [x + d[0], y + d[1]];
    }
    canWall(tx, ty) {
      if (!inB(tx, ty) || this.grid[key(tx, ty)] !== 0 || this.bombAt(tx, ty)) return false;
      if (this.items.some(it => it.x === tx && it.y === ty)) return false;
      for (const o of this.players) {
        if (o.state === 'dead') continue;
        if (o.cx === tx && o.cy === ty) return false;
        if (o.dir) { const d = DIRS[o.dir]; if (o.cx + d[0] === tx && o.cy + d[1] === ty) return false; }
      }
      return true;
    }
    placeWall(p) {
      if (p.wallCd > 0) return false;
      const [tx, ty] = this.wallTarget(p);
      if (!this.canWall(tx, ty)) return false;
      this.grid[key(tx, ty)] = 2; p.wallCd = CFG.wallCd;
      this.emit('wall', { x: tx, y: ty });
      return true;
    }

    explode(initial) {
      const queue = initial.slice();
      const done = new Set(queue.map(b => b.id));
      const broken = new Set();
      while (queue.length) {
        const b = queue.shift();
        const cells = [[b.x, b.y]];
        for (const dn of DIR_NAMES) {
          const d = DIRS[dn];
          for (let i = 1; i <= b.range; i++) {
            const x = b.x + d[0] * i, y = b.y + d[1] * i;
            if (!inB(x, y)) break;
            if (this.grid[key(x, y)] !== 0) { broken.add(key(x, y)); break; } // chướng ngại chặn 100% rồi vỡ
            cells.push([x, y]);
            const ob = this.bombAt(x, y);
            if (ob && !done.has(ob.id)) { done.add(ob.id); queue.push(ob); }
          }
        }
        this.bombs = this.bombs.filter(o => o !== b);
        for (const [x, y] of cells) this.flames.push({ x, y, t: CFG.flameTime, cx: b.x, cy: b.y });
        this.emit('boom', { x: b.x, y: b.y });
        const hitSet = new Set(cells.map(c => key(c[0], c[1])));
        for (const p of this.players) {
          if (p.state !== 'alive') continue;
          const [px, py] = this.cellOf(p);
          if (!hitSet.has(key(px, py))) continue;
          if (p.team === b.team && p.id !== b.owner) continue; // không sát thương đồng đội
          this.hit(p);
        }
      }
      for (const k of broken) {
        const type = this.grid[k];
        this.grid[k] = 0;
        const x = k % W, y = Math.floor(k / W);
        this.emit('break', { x, y });
        if (Math.random() < (type === 1 ? CFG.dropBlock : CFG.dropWall)) this.items.push({ x, y, type: randItem() });
      }
    }

    hit(p) {
      if (p.shieldT > 0) {
        p.hp = Math.max(0, p.hp - Math.round(p.maxHp * CFG.shieldDmg));
        this.emit('shieldHit', { id: p.id });
        if (p.hp <= 0) this.down(p);
      } else this.down(p);
    }

    down(p) {
      const [x, y] = this.cellOf(p);
      p.cx = x; p.cy = y; p.dir = null; p.prog = 0;
      p.state = 'downed'; p.downT = CFG.downTime; p.hp = 0; p.shieldT = 0;
      this.emit('down', { id: p.id });
    }

    revive(p, how, by) {
      p.state = 'alive'; p.downT = 0;
      p.hp = Math.max(p.hp, Math.round(p.maxHp * CFG.reviveHp));
      p.shieldT = 1.2; // bảo vệ ngắn sau khi hồi sinh
      this.emit('revive', { id: p.id, how, by: by && by.id });
    }

    applyItem(p, type) {
      if (type === 'revive') p.revives = Math.min(CFG.maxRevives, p.revives + 1);
      else if (type === 'range') p.range = Math.min(CFG.maxRange, p.range + 1);
      else if (type === 'speed') p.speedLv = Math.min(CFG.maxSpeedLv, p.speedLv + 1);
      else if (type === 'bomb') p.bombsMax = Math.min(CFG.maxBombs, p.bombsMax + 1);
      else if (type === 'heal') p.hp = Math.min(p.maxHp, p.hp + Math.round(p.maxHp * CFG.healAmt));
      this.emit('item', { id: p.id, item: type });
    }

    checkEnd() {
      const alive = new Set(this.players.filter(p => p.state !== 'dead').map(p => p.team));
      if (this.startTeams > 1 && alive.size <= 1) {
        this.over = true;
        this.result = alive.size === 1 ? { draw: false, winnerTeam: [...alive][0] } : { draw: true };
        this.emit('over', { result: this.result });
      }
    }

    getState() {
      const r2 = v => Math.round(v * 100) / 100;
      return {
        t: r2(this.time), mode: this.mode, w: W, h: H,
        grid: this.grid.join(''),
        bombs: this.bombs.map(b => [b.id, b.x, b.y, r2(b.t), b.range]),
        flames: this.flames.map(f => [f.x, f.y, r2(f.t), f.cx, f.cy]),
        items: this.items.map(i => [i.x, i.y, i.type]),
        players: this.players.map(p => {
          const d = p.dir ? DIRS[p.dir] : [0, 0];
          return {
            id: p.id, name: p.name, team: p.team, color: p.color, bot: p.bot,
            x: r2(p.cx + d[0] * p.prog), y: r2(p.cy + d[1] * p.prog), facing: p.facing, moving: !!p.dir,
            hp: p.hp, maxHp: p.maxHp, state: p.state, downT: r2(p.downT),
            shieldT: r2(p.shieldT), shieldCd: r2(p.shieldCd), wallCd: r2(p.wallCd),
            bombsMax: p.bombsMax, bombsUsed: this.bombs.filter(b => b.owner === p.id).length,
            range: p.range, speedLv: p.speedLv, revives: p.revives,
          };
        }),
        over: this.over, result: this.result, events: this.events,
      };
    }
  }

  // ---------- AI cho máy ----------
  const AI = {
    danger(g, extra) {
      const dz = new Array(W * H).fill(Infinity);
      const bombs = extra ? g.bombs.concat([extra]) : g.bombs;
      // ước lượng nổ dây chuyền: lặp để lan thời gian nổ sớm nhất
      const times = new Map(bombs.map(b => [b, b.t]));
      for (let iter = 0; iter < 3; iter++) {
        for (const b of bombs) {
          const t = times.get(b);
          for (const [x, y] of AI.blast(g, b)) {
            const ob = bombs.find(o => o !== b && o.x === x && o.y === y);
            if (ob && times.get(ob) > t) times.set(ob, t);
          }
        }
      }
      for (const b of bombs) {
        const t = times.get(b);
        for (const [x, y] of AI.blast(g, b)) dz[key(x, y)] = Math.min(dz[key(x, y)], t);
      }
      for (const f of g.flames) dz[key(f.x, f.y)] = Math.min(dz[key(f.x, f.y)], 0);
      return dz;
    },
    blast(g, b) {
      const cells = [[b.x, b.y]];
      for (const dn of DIR_NAMES) {
        const d = DIRS[dn];
        for (let i = 1; i <= b.range; i++) {
          const x = b.x + d[0] * i, y = b.y + d[1] * i;
          if (!inB(x, y) || g.grid[key(x, y)] !== 0) break;
          cells.push([x, y]);
        }
      }
      return cells;
    },
    // BFS trả về {dir, dist, x, y} của ô đích gần nhất thỏa goal
    bfs(g, sx, sy, passable, goal, maxD = 40) {
      const seen = new Set([key(sx, sy)]);
      let frontier = [[sx, sy, null, 0]];
      if (goal(sx, sy, 0)) return { dir: null, dist: 0, x: sx, y: sy };
      while (frontier.length) {
        const next = [];
        for (const [x, y, first, dist] of frontier) {
          for (const dn of DIR_NAMES) {
            const d = DIRS[dn];
            const nx = x + d[0], ny = y + d[1];
            if (seen.has(key(nx, ny)) || !passable(nx, ny, dist + 1)) continue;
            seen.add(key(nx, ny));
            const f = first || dn;
            if (goal(nx, ny, dist + 1)) return { dir: f, dist: dist + 1, x: nx, y: ny };
            if (dist + 1 < maxD) next.push([nx, ny, f, dist + 1]);
          }
        }
        frontier = next;
      }
      return null;
    },
    escape(g, p, dz, sx, sy) {
      const spd = CFG.baseSpeed + p.speedLv * CFG.speedStep;
      return AI.bfs(g, sx, sy,
        (x, y, dist) => g.canEnter(x, y) && dz[key(x, y)] > dist / spd + 0.35,
        (x, y) => dz[key(x, y)] === Infinity, 14);
    },
    enemyInLine(g, p, x, y, range) {
      for (const dn of DIR_NAMES) {
        const d = DIRS[dn];
        for (let i = 0; i <= range; i++) {
          const nx = x + d[0] * i, ny = y + d[1] * i;
          if (!inB(nx, ny) || g.grid[key(nx, ny)] !== 0) break;
          if (g.players.some(o => o.state === 'alive' && o.team !== p.team &&
            g.cellOf(o)[0] === nx && g.cellOf(o)[1] === ny)) return true;
        }
      }
      return false;
    },
    think(g, p, dt) {
      const ai = p.ai;
      if (p.state === 'downed') {
        if (p.revives > 0) { ai.rv = (ai.rv || 0) + dt; if (ai.rv > 0.8) { ai.rv = 0; p.actions.push('revive'); } }
        return;
      }
      if (p.dir) { p.input.dir = null; return; } // đi hết ô rồi suy nghĩ tiếp
      ai.think -= dt;
      const dz = AI.danger(g);
      const here = dz[key(p.cx, p.cy)];
      if (ai.think > 0) { p.input.dir = null; return; }
      ai.think = 0.18 + Math.random() * 0.35; // thời gian phản xạ để máy không hoàn hảo
      const x = p.cx, y = p.cy;

      if (here !== Infinity) {
        const e = AI.escape(g, p, dz, x, y);
        if (e && e.dir && Math.random() < 0.9) { p.input.dir = e.dir; return; }
        p.input.dir = null;
        // Không có đường thoát: dựng chướng ngại chắn bom, hoặc bật khiên
        if (p.wallCd <= 0) {
          for (const dn of DIR_NAMES) {
            const d = DIRS[dn];
            const tx = x + d[0], ty = y + d[1];
            if (!g.canWall(tx, ty)) continue;
            for (let i = 2; i <= CFG.maxRange; i++) {
              const bx = x + d[0] * i, by = y + d[1] * i;
              if (!inB(bx, by) || g.grid[key(bx, by)] !== 0) break;
              const b = g.bombAt(bx, by);
              if (b && b.range >= i) { p.facing = dn; p.actions.push('wall'); return; }
            }
          }
        }
        if (here < 0.7 && p.shieldCd <= 0 && p.shieldT <= 0) p.actions.push('shield');
        return;
      }

      // Cứu đồng đội
      const downedAlly = g.players.find(o => o !== p && o.team === p.team && o.state === 'downed');
      const safePass = (nx, ny) => g.canEnter(nx, ny) && dz[key(nx, ny)] === Infinity;
      if (downedAlly) {
        const r = AI.bfs(g, x, y, safePass, (nx, ny) => nx === downedAlly.cx && ny === downedAlly.cy, 20);
        if (r && r.dir) { p.input.dir = r.dir; return; }
      }

      // Đặt bom nếu cạnh chướng ngại hoặc kẻ địch trong tầm và có đường thoát
      const mine = g.bombs.filter(b => b.owner === p.id).length;
      if (mine < p.bombsMax && !g.bombAt(x, y)) {
        let worth = AI.enemyInLine(g, p, x, y, p.range);
        if (!worth) for (const dn of DIR_NAMES) {
          const d = DIRS[dn];
          if (inB(x + d[0], y + d[1]) && g.grid[key(x + d[0], y + d[1])] !== 0 && Math.random() < 0.85) worth = true;
        }
        if (worth) {
          const fake = { x, y, t: CFG.bombTime, range: p.range };
          const dz2 = AI.danger(g, fake);
          if (AI.escape(g, p, dz2, x, y)) { p.actions.push('bomb'); p.input.dir = null; return; }
        }
      }

      // Thỉnh thoảng đặt chướng ngại chắn đường kẻ địch ở gần
      if (p.wallCd <= 0 && Math.random() < 0.015 && g.players.some(o => o.team !== p.team && o.state === 'alive' && Math.abs(o.cx - x) + Math.abs(o.cy - y) <= 3)) {
        const tx = x + DIRS[p.facing][0], ty = y + DIRS[p.facing][1];
        if (g.canWall(tx, ty)) { p.actions.push('wall'); }
      }

      // Truy đuổi kẻ địch đang trọng thương hoặc ở gần (hung hăng hơn)
      if (Math.random() < 0.35) {
        const ch = AI.bfs(g, x, y, safePass, (nx, ny, dist) => dist > 0 && AI.enemyInLine(g, p, nx, ny, p.range), 30);
        if (ch && ch.dir) { p.input.dir = ch.dir; return; }
      }
      // Tìm vật phẩm
      const it = AI.bfs(g, x, y, safePass, (nx, ny) => g.items.some(i => i.x === nx && i.y === ny), 12);
      if (it && it.dir) { p.input.dir = it.dir; return; }
      // Tiến tới ô cạnh chướng ngại / kẻ địch
      const target = AI.bfs(g, x, y, safePass, (nx, ny, dist) => {
        if (dist === 0) return false;
        if (AI.enemyInLine(g, p, nx, ny, p.range)) return true;
        for (const dn of DIR_NAMES) {
          const d = DIRS[dn];
          if (inB(nx + d[0], ny + d[1]) && g.grid[key(nx + d[0], ny + d[1])] !== 0) return true;
        }
        return false;
      }, 30);
      if (target && target.dir) { p.input.dir = target.dir; return; }
      // Đi lang thang
      const opts = DIR_NAMES.filter(dn => safePass(x + DIRS[dn][0], y + DIRS[dn][1]));
      p.input.dir = opts.length && Math.random() < 0.5 ? opts[Math.floor(Math.random() * opts.length)] : null;
    },
  };

  const api = { Game, AI, CFG, COLORS, W, H, DIRS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BomEngine = api;
})(typeof self !== 'undefined' ? self : this);
