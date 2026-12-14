// Integral maximum flow with residual edges. A later task can displace an
// earlier one to another eligible day without spending the same minute twice.
interface Edge { to:number; reverse:number; left:number; capacity:number }
export class CapacityFlow {
  private edges:Edge[][] = [];
  node() { return this.edges.push([])-1; }
  connect(from:number,to:number,capacity:number) {
    const edge = {to,capacity,left:capacity,reverse:this.edges[to].length};
    this.edges[to].push({to:from,capacity:0,left:0,reverse:this.edges[from].length});
    this.edges[from].push(edge);
    return edge;
  }
  solve(source:number,sink:number) {
    const level = new Int32Array(this.edges.length);
    for (;;) {
      level.fill(-1);
      const queue = [source];
      level[source] = 0;
      for (let i=0;i<queue.length;i++) {
        const node = queue[i];
        for (const edge of this.edges[node]) if (edge.left>0 && level[edge.to]<0) {
          level[edge.to]=level[node]+1;
          queue.push(edge.to);
        }
      }
      if (level[sink]<0) return;
      const next = new Int32Array(level.length);
      const send = (node:number,limit:number):number => {
        if (node===sink) return limit;
        for (;next[node]<this.edges[node].length;next[node]++) {
          const edge = this.edges[node][next[node]];
          if (!edge.left || level[edge.to]!==level[node]+1) continue;
          const sent = send(edge.to,Math.min(limit,edge.left));
          if (sent) {
            edge.left-=sent;
            this.edges[edge.to][edge.reverse].left+=sent;
            return sent;
          }
        }
        return 0;
      };
      while (send(source,Number.MAX_SAFE_INTEGER)>0) { /* exhaust this level graph */ }
    }
  }
}
