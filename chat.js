/**
 * @file chat.js
 * @description Glue between this page and the embedded Chatwoot widget.
 *
 * The widget is normally embedded by Chatwoot's SDK, which remembers the
 * visitor between visits. This page iframes the widget directly, so it does
 * the small part of that job it needs:
 *
 *  - complete the widget's start-up handshake, without which it never loads
 *    the visitor's earlier messages or the agents' availability;
 *  - remember the visitor's conversation token and hand it back on the next
 *    visit, so reloading the page does not start a brand-new conversation;
 *  - show a loading indicator until the widget is up, and a "Reload" prompt
 *    if it never reports in;
 *  - show the unread message count in the tab title.
 *
 * Messages are only accepted from the widget's own origin and frame.
 */
(function () {
  'use strict';

  var STORAGE_KEY = 'cw_conversation';
  var MESSAGE_PREFIX = 'chatwoot-widget:';
  var LOAD_TIMEOUT_MS = 15000;

  var frame = document.getElementById('chat');
  var status = document.getElementById('status');
  var trouble = document.getElementById('trouble');
  if (!frame || !frame.dataset.src) return;

  var widgetUrl = new URL(frame.dataset.src);
  var baseTitle = document.title;
  var widgetReported = false;

  // A Chatwoot conversation token is a JWT: three base64url segments.
  function isToken(value) {
    return typeof value === 'string' && value.length <= 2048 && /^[\w-]+\.[\w-]+\.[\w-]+$/.test(value);
  }

  // Storage can be unavailable (private mode, blocked cookies); the chat
  // still works then, it just is not remembered.
  function readToken() {
    try {
      var value = window.localStorage.getItem(STORAGE_KEY);
      return isToken(value) ? value : null;
    } catch (e) {
      return null;
    }
  }

  function saveToken(value) {
    if (!isToken(value)) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, value);
    } catch (e) {
      /* not remembered; nothing else to do */
    }
  }

  function reveal() {
    frame.classList.add('is-ready');
  }

  function widgetIsUp() {
    widgetReported = true;
    reveal();
    if (status) status.hidden = true;
    if (trouble) trouble.hidden = true;
  }

  function sendToWidget(event, data) {
    var payload = Object.assign({ event: event }, data);
    frame.contentWindow.postMessage(MESSAGE_PREFIX + JSON.stringify(payload), widgetUrl.origin);
  }

  // Inside an iframe the widget waits for its embedder before it finishes
  // starting up: only after "config-set" does it load the visitor's earlier
  // messages and the agents' availability. Chatwoot's SDK normally sends
  // this; here the page has to.
  function configureWidget() {
    sendToWidget('config-set', {
      position: 'right',
      // Not `true`: that makes the widget show a "close" button, and there
      // is nothing to close on a page that is only the chat.
      hideMessageBubble: false,
      showPopoutButton: false,
      showUnreadMessagesDialog: false,
      widgetStyle: 'standard',
      darkMode: 'light',
    });
    // The widget is the whole page, so it is always "open".
    sendToWidget('toggle-open', { isOpen: true });
  }

  // Tab-title badge, e.g. "(2) AswinCloud Support". Two sources:
  //  - the widget's own unread count (replies not yet opened), and
  //  - replies that arrived while this tab was in the background. The widget
  //    marks those as read straight away when the conversation is on screen,
  //    so without this the visitor waiting in another tab would see nothing.
  var widgetUnread = 0;
  var missedWhileHidden = 0;

  function updateTitle() {
    var n = Math.max(widgetUnread, document.hidden ? missedWhileHidden : 0);
    document.title = n > 0 ? '(' + (n > 99 ? '99+' : n) + ') ' + baseTitle : baseTitle;
  }

  function setUnread(count) {
    var n = Math.floor(Number(count));
    widgetUnread = n > 0 ? n : 0;
    updateTitle();
  }

  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) missedWhileHidden = 0;
    updateTitle();
  });

  window.addEventListener('message', function (e) {
    if (e.origin !== widgetUrl.origin || e.source !== frame.contentWindow) return;
    if (typeof e.data !== 'string' || e.data.indexOf(MESSAGE_PREFIX) !== 0) return;

    var message;
    try {
      message = JSON.parse(e.data.slice(MESSAGE_PREFIX.length));
    } catch (err) {
      return;
    }
    if (!message || typeof message !== 'object') return;

    switch (message.event) {
      case 'loaded':
        if (message.config) saveToken(message.config.authToken);
        configureWidget();
        widgetIsUp();
        break;
      case 'setAuthCookie':
        if (message.data) saveToken(message.data.widgetAuthToken);
        break;
      case 'handleNotificationDot':
        setUnread(message.unreadMessageCount);
        break;
      case 'playAudio':
        // Sent once for every reply from an agent.
        if (document.hidden) {
          missedWhileHidden += 1;
          updateTitle();
        }
        break;
      default:
        break;
    }
  });

  // Whatever the iframe ended up loading, show it: never keep a working
  // widget hidden just because its "loaded" message was missed.
  frame.addEventListener('load', reveal);

  window.setTimeout(function () {
    if (widgetReported) return;
    if (status) status.hidden = true;
    if (trouble) trouble.hidden = false;
  }, LOAD_TIMEOUT_MS);

  var reloadButton = document.getElementById('trouble-reload');
  if (reloadButton) {
    reloadButton.addEventListener('click', function () {
      window.location.reload();
    });
  }
  var dismissButton = document.getElementById('trouble-dismiss');
  if (dismissButton) {
    dismissButton.addEventListener('click', function () {
      trouble.hidden = true;
    });
  }

  var token = readToken();
  if (token) widgetUrl.searchParams.set(STORAGE_KEY, token);
  frame.src = widgetUrl.href;
})();
