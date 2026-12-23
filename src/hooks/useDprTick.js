// SPDX-License-Identifier: Apache-2.0
/**
 * 设备像素比（DPR）变化触发器。
 *
 * Canvas 的位图尺寸依赖 window.devicePixelRatio：从普通屏拖到高分屏时，
 * 浏览器会触发 matchMedia 的 resolution 变化。这里返回一个递增的 tick，
 * 让调用方的重绘 effect 依赖它即可，不用自己处理 matchMedia。
 */
import { useEffect, useState } from 'react';

export default function useDprTick() {
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let mq = null;
    const bump = () => setTick(v => v + 1);

    // 窗口尺寸变化也可能改变 DPR（例如缩放浏览器），统一重绘一次。
    window.addEventListener('resize', bump);

    // matchMedia 只监听「当前 DPR」，触发一次后需要重新监听新的 DPR。
    const watch = () => {
      mq = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      mq.addEventListener('change', onChange, { once: true });
    };

    function onChange() {
      bump();
      watch();
    }

    watch();

    return () => {
      window.removeEventListener('resize', bump);
      mq?.removeEventListener('change', onChange);
    };
  }, []);

  return tick;
}