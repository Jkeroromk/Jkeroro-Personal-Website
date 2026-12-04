'use client';

import { useEffect, useRef } from 'react';

export default function ClientScripts() {
  const loadingRef = useRef(false);

  // iPhone Duo 外屏：摄像头 + 状态栏在右侧，形成一条只有一边有的「侧栏」（右边 inset 很大、左边没有）。
  // 检测到时给 <html> 加 data-rail="right"，globals.css 会把右下角的浮动按钮挪进这条侧栏里，
  // 不再压在页面内容上。普通 iPhone 横屏左右 inset 一样大，不会触发。
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const probe = document.createElement('div');
    probe.setAttribute('aria-hidden', 'true');
    probe.style.cssText =
      'position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;' +
      'padding-left:env(safe-area-inset-left,0px);padding-right:env(safe-area-inset-right,0px);';
    document.body.appendChild(probe);
    const root = document.documentElement;
    const update = () => {
      const cs = getComputedStyle(probe);
      const l = parseFloat(cs.paddingLeft) || 0;
      const r = parseFloat(cs.paddingRight) || 0;
      if (r >= 64 && r - l >= 32) root.dataset.rail = 'right';
      else delete root.dataset.rail;
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
      probe.remove();
      delete root.dataset.rail;
    };
  }, []);

  useEffect(() => {
    // 统一使用 npm 包中的 Three.js，避免重复导入
    if (typeof window === 'undefined') return;
    if (window.THREE || loadingRef.current) return;

    const loadThree = () => {
      if (window.THREE || loadingRef.current) return;
      loadingRef.current = true;

      import('three').then((THREE) => {
        if (window.THREE) {
          loadingRef.current = false;
          return;
        }
        window.THREE = THREE;

        import('three/addons/controls/OrbitControls.js').then(({ OrbitControls }) => {
          if (window.THREE) {
            window.THREE.OrbitControls = OrbitControls;
          }
          loadingRef.current = false;
        }).catch(() => {
          loadingRef.current = false;
        });
      }).catch(() => {
        loadingRef.current = false;
      });
    };

    // 延迟到浏览器空闲时加载 Three.js，避免阻塞首屏渲染
    if ('requestIdleCallback' in window) {
      requestIdleCallback(loadThree, { timeout: 3000 });
    } else {
      setTimeout(loadThree, 1000);
    }
  }, []);

  return null;
}
