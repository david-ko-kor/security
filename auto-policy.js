/* Keep an explicit stop latched, including across a page refresh in this tab. */
(function(root) {
  'use strict';
  class AutoPolicy {
    constructor(storage) {
      this.storage = storage;
      this.paused = false;
      try { this.paused = storage?.getItem('aiGate.operatorPaused') === 'true'; } catch (_) {}
    }
    pause() { this.setPaused(true); }
    resume() { this.setPaused(false); }
    setPaused(value) {
      this.paused = value;
      try { this.storage?.setItem('aiGate.operatorPaused', String(value)); } catch (_) {}
    }
    shouldStart(state) {
      return !this.paused && state.server && state.token && state.model && state.camera
        && state.board && state.closed && state.label && !state.running && !state.busy;
    }
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { AutoPolicy };
  else root.AIGateAutoPolicy = AutoPolicy;
})(typeof window !== 'undefined' ? window : globalThis);
