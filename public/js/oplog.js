// Histórico de operações de uma faixa. Compartilhado entre servidor e cliente:
// os dois aplicam as mesmas mensagens na mesma ordem e chegam ao mesmo desenho.

export const SHAPES = ['redonda', 'quadrada', 'chata', 'aquarela', 'giz', 'carvao', 'spray', 'marcatexto', 'pontilhado'];
export const TOOLS = ['pincel', 'lapis', 'borracha'];
export const MAX_UNDO = 50;

export function createModel() {
  return { ops: [], redo: [], undos: 0 };
}

function findActive(model, sid) {
  for (let i = model.ops.length - 1; i >= 0; i--) {
    const o = model.ops[i];
    if (o.sid === sid) return o.k === 'stroke' && !o.done ? o : null;
  }
  return null;
}

function finishActive(model) {
  const ended = [];
  for (const o of model.ops) {
    if (o.k === 'stroke' && !o.done) {
      o.done = true;
      ended.push(o);
    }
  }
  return ended;
}

function pushOp(model, op) {
  const ended = finishActive(model);
  model.ops.push(op);
  model.redo.length = 0;
  model.undos = 0;
  return ended;
}

/**
 * Aplica uma mensagem ao modelo. Devolve o efeito para quem precisa redesenhar,
 * ou null se a mensagem não faz sentido no estado atual.
 */
export function applyMsg(model, m) {
  switch (m.k) {
    case 's': {
      const op = {
        k: 'stroke',
        sid: m.sid,
        meta: { tool: m.tool, shape: m.shape, color: m.color, alpha: m.alpha, size: m.size, hard: m.hard },
        pts: m.pts.slice(),
        done: false,
      };
      const ended = pushOp(model, op);
      return { type: 'start', op, ended };
    }
    case 'p': {
      const op = findActive(model, m.sid);
      if (!op) return null;
      for (const p of m.pts) op.pts.push(p);
      return { type: 'points', op, pts: m.pts };
    }
    case 'e': {
      const op = findActive(model, m.sid);
      if (!op) return null;
      op.done = true;
      return { type: 'end', op };
    }
    case 'f': {
      const op = { k: 'fill', sid: m.sid, x: m.x, y: m.y, color: m.color, alpha: m.alpha, tol: m.tol, mode: m.mode };
      const ended = pushOp(model, op);
      return { type: 'op', op, ended };
    }
    case 'c': {
      const op = { k: 'clear', sid: m.sid };
      const ended = pushOp(model, op);
      return { type: 'op', op, ended };
    }
    case 'u': {
      const last = model.ops[model.ops.length - 1];
      if (!last || (last.k === 'stroke' && !last.done) || model.undos >= MAX_UNDO) return null;
      model.redo.push(model.ops.pop());
      model.undos++;
      return { type: 'replay' };
    }
    case 'r': {
      if (!model.redo.length) return null;
      model.ops.push(model.redo.pop());
      model.undos = Math.max(0, model.undos - 1);
      return { type: 'replay' };
    }
    default:
      return null;
  }
}

export function countPoints(model) {
  let n = 0;
  for (const o of model.ops) if (o.pts) n += o.pts.length;
  for (const o of model.redo) if (o.pts) n += o.pts.length;
  return n;
}
