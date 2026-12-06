/* Teachable Machine 0.8.5 inference wrappers have no truncatedModel.
 * Dispose the loaded LayersModel, not the wrapper's training-only disposer.
 */
(function (root) {
  'use strict';
  const disposed = new WeakSet();
  function disposeModel(wrapper, warn = console.warn) {
    if (!wrapper || disposed.has(wrapper)) return;
    try {
      const target = wrapper.model && typeof wrapper.model.dispose === 'function'
        ? wrapper.model : wrapper;
      if (disposed.has(target)) {
        disposed.add(wrapper);
        return;
      }
      if (typeof target.dispose === 'function') target.dispose();
      disposed.add(target);
      disposed.add(wrapper);
    } catch (error) {
      // Cleanup must never turn a successful model replacement into a UI error.
      warn('이전 모델 메모리 정리 실패:', error);
    }
  }
  const api = { disposeModel };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AIGateModelLifecycle = api;
})(typeof window !== 'undefined' ? window : globalThis);
