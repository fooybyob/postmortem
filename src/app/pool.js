/** One running Stockfish. Handles one position at a time. */
class Engine {
  constructor(start, onDead, limit) {
    this.limit = limit;
    this.link = start({ onLine: (line) => this.read(line), onDead: () => this.fail(onDead) });
    this.send('uci');
    this.send('setoption name Hash value 32');
  }

  send(command) {
    this.link.send(command);
  }

  run(job) {
    this.job = job;
    this.lines = [];
    this.send(`setoption name MultiPV value ${job.width ?? 2}`);
    this.send(`position fen ${job.fen}${job.moves?.length ? ` moves ${job.moves.join(' ')}` : ''}`);
    this.send(`go depth ${job.depth}${this.limit ? ` nodes ${this.limit(job.depth)}` : ''}`);
  }

  read(line) {
    if (!this.job) return;
    if (line.startsWith('info ') && line.includes(' pv ') && !/(lower|upper)bound/.test(line)) {
      const n = Number(/ multipv (\d+)/.exec(line)?.[1] ?? 1);
      const [, kind, value] = / score (cp|mate) (-?\d+)/.exec(line);
      this.lines[n - 1] = {
        score: { [kind]: Number(value) },
        depth: Number(/ depth (\d+)/.exec(line)[1]),
        pv: line.split(' pv ')[1].split(' '),
      };
    } else if (line.startsWith('bestmove')) {
      const { job, lines } = this;
      this.job = null;
      // An interrupted second line can lag behind; keep only complete ones.
      const complete = lines.filter(Boolean);
      complete.length ? job.resolve({ lines: complete }) : job.reject(new Error('The engine gave no answer for this position.'));
      this.onIdle?.();
    }
  }

  fail(onDead) {
    if (this.dead) return;
    this.dead = true;
    this.job?.reject(new Error('The chess engine stopped unexpectedly.'));
    this.job = null;
    onDead(this);
  }

  stop() {
    this.dead = true;
    this.link.stop();
  }
}

const BACKGROUND = 5;

/** Shares positions out over several engines. Lower `priority` numbers go first. */
export class EnginePool {
  /**
   * `start({ onLine, onDead })` starts an engine and answers { send(command), stop() }.
   * `limit(depth)` is the most positions to look through before settling for less depth. Without it there is no limit.
   */
  constructor(size, start, limit) {
    this.size = size;
    this.limit = limit;
    this.start = start;
    this.engines = [];
    this.queue = [];
    this.closed = false;
    this.quiet = Math.max(1, Math.floor(size / 2)); // background work leaves the rest of the computer alone
  }

  analyse(job) {
    return new Promise((resolve, reject) => {
      this.queue.push({ priority: BACKGROUND, ...job, resolve, reject });
      this.pump();
    });
  }

  /** Drops waiting positions that belong to `group`. Ones already running finish. */
  cancel(group) {
    this.queue = this.queue.filter((job) => {
      if (job.group !== group) return true;
      job.reject(new Error('cancelled'));
      return false;
    });
  }

  setPriority(group, priority) {
    for (const job of this.queue) if (job.group === group) job.priority = priority;
    this.pump();
  }

  pump() {
    while (!this.closed && this.queue.length) {
      let next = 0;
      for (let i = 1; i < this.queue.length; i++) if (this.queue[i].priority < this.queue[next].priority) next = i;
      if (this.queue[next].priority >= BACKGROUND && this.engines.filter((e) => e.job).length >= this.quiet) return;
      let engine = this.engines.find((e) => !e.job);
      if (!engine) {
        if (this.engines.length >= this.size) return;
        engine = new Engine(this.start, (dead) => {
          this.engines = this.engines.filter((e) => e !== dead);
          if (!this.closed) setTimeout(() => this.pump(), 500);
        }, this.limit);
        engine.onIdle = () => this.pump();
        this.engines.push(engine);
      }
      engine.run(this.queue.splice(next, 1)[0]);
    }
  }

  close() {
    this.closed = true;
    for (const job of this.queue.splice(0)) job.reject(new Error('cancelled'));
    for (const engine of this.engines) engine.stop();
  }
}
