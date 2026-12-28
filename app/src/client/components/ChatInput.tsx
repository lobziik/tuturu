/**
 * Chat input bar — contenteditable div with send button.
 * Uses contenteditable instead of textarea to avoid iOS Safari's
 * form accessory bar (prev/next/done toolbar above keyboard).
 *
 * @module components/ChatInput
 */

import { useState, useCallback } from 'preact/hooks';
import type { RefObject } from 'preact';
import { isChatTextWithinLimit } from '../../shared/validation';

interface ChatInputProps {
  /** Callback when user sends a message */
  onSend: (text: string) => void;
  /** External ref to the editable element (for parent-driven refocus) */
  inputRef: RefObject<HTMLDivElement>;
  /** When true, input is greyed out and send is blocked (e.g. WS disconnected) */
  disabled?: boolean;
}

/** Chat input bar with auto-growing contenteditable and send button */
export function ChatInput({ onSend, inputRef, disabled = false }: Readonly<ChatInputProps>) {
  const [canSend, setCanSend] = useState(false);
  const [tooLong, setTooLong] = useState(false);

  /** Get plain text from editable div (innerText preserves line breaks from <br>) */
  const getText = (): string => inputRef.current?.innerText ?? '';

  /** Recalculate height to fit content, capped by CSS max-height */
  const autoGrow = () => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${String(el.scrollHeight)}px`;
  };

  const doSend = useCallback(() => {
    if (disabled) return;
    const trimmed = getText().trim();
    // Too long: keep the text for editing. The server closes the connection on
    // oversized messages, so sending it would lose the text and drop any call.
    if (trimmed.length === 0 || !isChatTextWithinLimit(trimmed)) return;
    onSend(trimmed);
    if (inputRef.current) {
      inputRef.current.innerHTML = '';
      inputRef.current.style.height = 'auto';
      inputRef.current.focus();
    }
    setCanSend(false);
  }, [onSend, inputRef, disabled]);

  const handleInput = useCallback(() => {
    const trimmed = getText().trim();
    const fits = isChatTextWithinLimit(trimmed);
    setCanSend(trimmed.length > 0 && fits);
    setTooLong(!fits);
    autoGrow();
  }, []);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        doSend();
      }
    },
    [doSend],
  );

  /** Strip HTML on paste — only allow plain text */
  const handlePaste = useCallback(
    (e: ClipboardEvent) => {
      e.preventDefault();
      const text = e.clipboardData?.getData('text/plain') ?? '';
      const selection = document.getSelection();
      if (!selection || selection.rangeCount === 0) return;
      const range = selection.getRangeAt(0);
      range.deleteContents();
      range.insertNode(document.createTextNode(text));
      selection.collapseToEnd();
      // DOM changes made from script don't fire an input event
      handleInput();
    },
    [handleInput],
  );

  const handleFocus = useCallback(() => {
    // Safety net for iOS keyboard: scroll input into view after keyboard appears
    setTimeout(() => {
      inputRef.current?.scrollIntoView({ block: 'nearest' });
    }, 300);
  }, [inputRef]);

  /**
   * Prevent mousedown default on send button to stop it from stealing focus
   * from the editable div. Keeps iOS keyboard open after sending.
   */
  const preventFocusSteal = useCallback((e: MouseEvent) => {
    e.preventDefault();
  }, []);

  return (
    <div class={`chat-input-bar${disabled ? ' chat-input-bar-disabled' : ''}`}>
      <div // NOSONAR: contenteditable used intentionally in attempt to avoid iOS Safari form accessory bar.
        // Doesn't work, though... :/
        ref={inputRef}
        class="chat-text-input"
        contentEditable={!disabled}
        role="textbox"
        aria-label="Message"
        aria-disabled={disabled}
        aria-invalid={tooLong}
        tabIndex={disabled ? -1 : 0}
        data-placeholder={disabled ? 'Offline...' : 'Message...'}
        onInput={handleInput}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        onFocus={handleFocus}
      />
      {tooLong && (
        <span class="chat-input-error" role="alert">
          Message is too long
        </span>
      )}
      <button
        class="chat-send-btn"
        type="button"
        disabled={!canSend || disabled}
        onMouseDown={preventFocusSteal}
        onClick={doSend}
        aria-label="Send message"
      >
        &#x27A4;
      </button>
    </div>
  );
}
