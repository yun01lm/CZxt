// SPDX-License-Identifier: Apache-2.0
/**
 * 伪代码展示组件。
 *
 * 两种形态：
 *  - 默认：标题 + 行号 + 代码，始终展开；
 *  - foldable：用 <details> 包起来，适合放在右侧栏底部。
 * active 是要高亮的行下标数组，tone 决定高亮颜色（good / bad）。
 */
export default function PseudoCode({ title, lines, active = [], tone = '', foot, id, foldable = false }) {
  const head = (
    <>
      <span className="pseudo-title">{title}</span>
      {foot && <span className="pseudo-foot">{foot}</span>}
    </>
  );

  const body = (
    <ol className="pseudo-body">
      {lines.map((ln, i) => {
        const on = active.includes(i);
        return (
          <li key={i} className={'pseudo-line' + (on ? ' on' : '') + (on && tone ? ' ' + tone : '')}>
            <span className="pseudo-n">{String(i + 1).padStart(2, '0')}</span>
            <code>{ln.code}</code>
          </li>
        );
      })}
    </ol>
  );

  // 可折叠形态：summary 里放标题，展开后显示代码。
  if (foldable) {
    return (
      <details className="pseudo pseudo-fold" id={id}>
        <summary className="pseudo-head">{head}</summary>
        {body}
      </details>
    );
  }

  return (
    <div className="pseudo" id={id}>
      <div className="pseudo-head">{head}</div>
      {body}
    </div>
  );
}