(() => {
  'use strict';

  const embed = 'https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js';
  const chart = document.getElementById('globalChart');
  const message = document.getElementById('globalMessage');
  const external = document.getElementById('globalExternal');
  const buttons = [...document.querySelectorAll('#globalMarkets button')];
  let widget;

  function show(symbol) {
    buttons.forEach((btn) => {
      const active = btn.dataset.symbol === symbol;
      btn.classList.toggle('on', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    external.href = 'https://www.tradingview.com/chart/?symbol=' + encodeURIComponent(symbol);
    const url = new URL(location.href);
    url.searchParams.set('symbol', symbol);
    history.replaceState(null, '', url);
    widget?.remove();

    const container = document.createElement('div');
    container.className = 'tradingview-widget-container';
    const frame = document.createElement('div');
    frame.className = 'tradingview-widget-container__widget';
    frame.title = 'TradingView 全球行情';
    const credit = document.createElement('div');
    credit.className = 'tradingview-widget-copyright';
    const link = document.createElement('a');
    link.href = 'https://www.tradingview.com/';
    link.target = '_blank';
    link.rel = 'noopener nofollow';
    link.textContent = '市场行情由 TradingView 提供';
    credit.append(link);
    const script = document.createElement('script');
    script.src = embed;
    script.async = true;
    script.textContent = JSON.stringify({
      autosize: true, symbol, interval: 'D', timezone: 'exchange', theme: 'light',
      style: '1', locale: 'zh_CN', allow_symbol_change: true,
      hide_top_toolbar: false, hide_side_toolbar: false, withdateranges: true,
      hide_volume: false, details: false,
    });
    script.addEventListener('load', () => {
      if (widget === container) message.hidden = true;
    });
    script.addEventListener('error', () => {
      if (widget !== container) return;
      widget.remove();
      message.hidden = false;
      message.textContent = '无法连接嵌入图表，请用上方链接在 TradingView 打开。';
    });
    message.hidden = false;
    message.textContent = '正在连接 TradingView…';
    widget = container;
    container.append(frame, credit, script);
    chart.append(container);
  }

  buttons.forEach((btn) => btn.addEventListener('click', () => show(btn.dataset.symbol)));
  const requested = new URLSearchParams(location.search).get('symbol');
  show(requested && /^[A-Z0-9_.-]+:[A-Z0-9_.!-]+$/i.test(requested) ? requested : buttons[0].dataset.symbol);
})();
