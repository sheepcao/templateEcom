// Assign classes to window so they survive bfcache re-execution.
// class declarations cannot be re-declared in the same scope, causing SyntaxError
// when bfcache restores the page and re-runs defer scripts.

if (!window.CartRemoveButton) {
  window.CartRemoveButton = class CartRemoveButton extends HTMLElement {
    constructor() {
      super();

      this.addEventListener('click', (event) => {
        event.preventDefault();
        const cartItems = this.closest('cart-items') || this.closest('cart-drawer-items');
        cartItems?.updateQuantity(this.dataset.index, 0, event);
      });
    }
  };
}

if (!customElements.get('cart-remove-button')) {
  customElements.define('cart-remove-button', window.CartRemoveButton);
}

if (!window.CartItems) {
  window.CartItems = class CartItems extends HTMLElement {
    constructor() {
      super();
      this.lineItemStatusElement =
        document.getElementById('shopping-cart-line-item-status') || document.getElementById('CartDrawer-LineItemStatus');

      const debouncedOnChange = debounce((event) => {
        this.onChange(event);
      }, ON_CHANGE_DEBOUNCE_TIMER);

      this.addEventListener('change', debouncedOnChange.bind(this));
    }

      cartUpdateUnsubscriber = undefined;

      connectedCallback() {
        this.cartUpdateUnsubscriber = subscribe(PUB_SUB_EVENTS.cartUpdate, (event) => {
          if (event.source === 'cart-items') return;
          return this.onCartUpdate();
        });
      }

      disconnectedCallback() {
        if (this.cartUpdateUnsubscriber) {
          this.cartUpdateUnsubscriber();
        }
      }

      getQuantityInput(line) {
        return document.getElementById(`Quantity-${line}`) || document.getElementById(`Drawer-quantity-${line}`);
      }

      getPersistedQuantity(line) {
        const input = this.getQuantityInput(line);
        if (!input) return 0;

        const persistedValue = parseInt(input.getAttribute('value'), 10);
        if (!Number.isNaN(persistedValue)) return persistedValue;

        const currentValue = parseInt(input.value, 10);
        return Number.isNaN(currentValue) ? 0 : currentValue;
      }

      resetQuantityInput(line) {
        const input = this.getQuantityInput(line);
        if (!input) return;

        const persistedValue = this.getPersistedQuantity(line);
        input.value = persistedValue;
        input.setAttribute('value', persistedValue);
        this.isEnterPressed = false;
      }

      setValidity(event, index, message) {
        event.target.setCustomValidity(message);
        event.target.reportValidity();
        this.resetQuantityInput(index);
        event.target.select();
      }

      validateQuantity(event) {
        const inputValue = parseInt(event.target.value, 10);
        const index = event.target.dataset.index;
        let message = '';

        if (inputValue < event.target.dataset.min) {
          message = window.quickOrderListStrings.min_error.replace('[min]', event.target.dataset.min);
        } else if (inputValue > parseInt(event.target.max, 10)) {
          message = window.quickOrderListStrings.max_error.replace('[max]', event.target.max);
        } else if (inputValue % parseInt(event.target.step, 10) !== 0) {
          message = window.quickOrderListStrings.step_error.replace('[step]', event.target.step);
        }

        if (message) {
          this.setValidity(event, index, message);
          return;
        }

        event.target.setCustomValidity('');
        event.target.reportValidity();
        this.updateQuantity(
          index,
          inputValue,
          event,
          document.activeElement?.getAttribute('name'),
          event.target.dataset.quantityVariantId
        );
      }

      onChange(event) {
        this.validateQuantity(event);
      }

      onCartUpdate() {
        if (this.tagName === 'CART-DRAWER-ITEMS') {
          return fetch(`${routes.cart_url}?section_id=cart-drawer`)
            .then((response) => response.text())
            .then((responseText) => {
              const html = new DOMParser().parseFromString(responseText, 'text/html');
              const selectors = ['cart-drawer-items', '.cart-drawer__footer'];

              for (const selector of selectors) {
                const targetElement = document.querySelector(selector);
                const sourceElement = html.querySelector(selector);
                if (targetElement && sourceElement) {
                  targetElement.replaceWith(sourceElement);
                }
              }
            })
            .catch((error) => {
              console.error(error);
            });
        }

        return fetch(`${routes.cart_url}?section_id=main-cart-items`)
          .then((response) => response.text())
          .then((responseText) => {
            const html = new DOMParser().parseFromString(responseText, 'text/html');
            const sourceQty = html.querySelector('cart-items');
            if (sourceQty) this.innerHTML = sourceQty.innerHTML;
          })
          .catch((error) => {
            console.error(error);
          });
      }

      getSectionsToRender() {
        return [
          {
            id: 'main-cart-items',
            section: document.getElementById('main-cart-items')?.dataset.id,
            selector: '.js-contents',
          },
          {
            id: 'cart-icon-bubble',
            section: 'cart-icon-bubble',
            selector: '.shopify-section',
          },
          {
            id: 'cart-live-region-text',
            section: 'cart-live-region-text',
            selector: '.shopify-section',
          },
          {
            id: 'main-cart-footer',
            section: document.getElementById('main-cart-footer')?.dataset.id,
            selector: '.js-contents',
          },
        ].filter((section) => section.section);
      }

      syncCustomCartCount(itemCount) {
        if (typeof window.cocaUpdateCartCount === 'function') {
          window.cocaUpdateCartCount(itemCount);
          return;
        }

        document.querySelectorAll('.coca-cart-count').forEach((element) => {
          element.textContent = itemCount;
          element.style.display = itemCount > 0 ? '' : 'none';
        });
      }

      updateQuantity(line, quantity, event, name, variantId) {
        const isRemoveAction = !!event.currentTarget?.closest('cart-remove-button');
        const eventTarget = isRemoveAction ? 'clear' : 'change';
        const cartPerformanceUpdateMarker = CartPerformance.createStartingMarker(`${eventTarget}:user-action`);
        const previousQuantity = this.getPersistedQuantity(line);

        this.enableLoading(line);

        const body = JSON.stringify({
          line,
          quantity,
          sections: this.getSectionsToRender().map((section) => section.section),
          sections_url: window.location.pathname,
        });

        fetch(`${routes.cart_change_url}`, { ...fetchConfig(), body })
          .then((response) => response.text())
          .then((state) => {
            let parsedState;

            try {
              parsedState = JSON.parse(state);
            } catch (error) {
              error.cartResponse = state;
              throw error;
            }

            CartPerformance.measure(`${eventTarget}:paint-updated-sections`, () => {
              const quantityElement = this.getQuantityInput(line);
              const items = document.querySelectorAll('.cart-item');

              if (parsedState.errors) {
                this.resetQuantityInput(line);
                this.updateLiveRegions(line, parsedState.errors);
                return;
              }

              this.classList.toggle('is-empty', parsedState.item_count === 0);
              const cartDrawerWrapper = document.querySelector('cart-drawer');
              const cartFooter = document.getElementById('main-cart-footer');

              if (cartFooter) cartFooter.classList.toggle('is-empty', parsedState.item_count === 0);
              if (cartDrawerWrapper) cartDrawerWrapper.classList.toggle('is-empty', parsedState.item_count === 0);
              this.syncCustomCartCount(parsedState.item_count);

              this.getSectionsToRender().forEach((section) => {
                const container = document.getElementById(section.id);
                if (!container) return;

                const elementToReplace = container.querySelector(section.selector) || container;
                const sectionHTML = parsedState.sections ? parsedState.sections[section.section] : null;
                const nextHTML = this.getSectionInnerHTML(sectionHTML, section.selector);

                if (nextHTML === null) {
                  console.warn('Cart section update skipped:', section.id, section.section);
                  return;
                }

                elementToReplace.innerHTML = nextHTML;
              });

              const updatedValue = parsedState.items[line - 1] ? parsedState.items[line - 1].quantity : undefined;
              let message = '';

              if (items.length === parsedState.items.length && updatedValue !== parseInt(quantityElement?.value, 10)) {
                if (typeof updatedValue === 'undefined') {
                  message = window.cartStrings.error;
                } else {
                  message = window.cartStrings.quantityError.replace('[quantity]', updatedValue);
                }
              }

              this.updateLiveRegions(line, message);

              const lineItem =
                document.getElementById(`CartItem-${line}`) || document.getElementById(`CartDrawer-Item-${line}`);
              const focusTarget = lineItem && name ? lineItem.querySelector(`[name="${name}"]`) : null;
              const emptyDrawerContainer = cartDrawerWrapper?.querySelector('.drawer__inner-empty');
              const emptyDrawerLink = cartDrawerWrapper?.querySelector('a');
              const fallbackCartItemName = document.querySelector('.cart-item__name');

              if (focusTarget) {
                if (cartDrawerWrapper) {
                  trapFocus(cartDrawerWrapper, focusTarget);
                } else if (typeof focusTarget.focus === 'function') {
                  focusTarget.focus();
                }
              } else if (parsedState.item_count === 0 && cartDrawerWrapper && emptyDrawerContainer && emptyDrawerLink) {
                trapFocus(emptyDrawerContainer, emptyDrawerLink);
              } else if (cartDrawerWrapper && fallbackCartItemName) {
                trapFocus(cartDrawerWrapper, fallbackCartItemName);
              }
            });

            publish(PUB_SUB_EVENTS.cartUpdate, { source: 'cart-items', cartData: parsedState, variantId: variantId });
          })
          .catch((error) => {
            this.resetQuantityInput(line);
            this.querySelectorAll('.loading__spinner').forEach((overlay) => overlay.classList.add('hidden'));

            const errors = document.getElementById('cart-errors') || document.getElementById('CartDrawer-CartErrors');
            if (errors) errors.textContent = '';

            this.updateLiveRegions(line, window.cartStrings.error);
            console.error('Cart update failed:', error || window.cartStrings.error, {
              line,
              requestedQuantity: quantity,
              previousQuantity,
            });
          })
          .finally(() => {
            this.disableLoading(line);
            CartPerformance.measureFromMarker(`${eventTarget}:user-action`, cartPerformanceUpdateMarker);
          });
      }

      updateLiveRegions(line, message) {
        const lineItemError =
          document.getElementById(`Line-item-error-${line}`) || document.getElementById(`CartDrawer-LineItemError-${line}`);
        const errorText = lineItemError?.querySelector('.cart-item__error-text');

        if (errorText) errorText.textContent = message || '';

        if (message) {
          console.error('Cart update message:', message);
        }

        this.lineItemStatusElement?.setAttribute('aria-hidden', true);

        const cartStatus =
          document.getElementById('cart-live-region-text') || document.getElementById('CartDrawer-LiveRegionText');
        cartStatus?.setAttribute('aria-hidden', false);

        setTimeout(() => {
          cartStatus?.setAttribute('aria-hidden', true);
        }, 1000);
      }

      getSectionInnerHTML(html, selector) {
        if (!html) return null;
        const selected = new DOMParser().parseFromString(html, 'text/html').querySelector(selector);
        return selected ? selected.innerHTML : null;
      }

      enableLoading(line) {
        const mainCartItems = document.getElementById('main-cart-items') || document.getElementById('CartDrawer-CartItems');
        mainCartItems?.classList.add('cart__items--disabled');

        const cartItemElements = this.querySelectorAll(`#CartItem-${line} .loading__spinner`);
        const cartDrawerItemElements = this.querySelectorAll(`#CartDrawer-Item-${line} .loading__spinner`);

        [...cartItemElements, ...cartDrawerItemElements].forEach((overlay) => overlay.classList.remove('hidden'));

        document.activeElement?.blur();
        this.lineItemStatusElement?.setAttribute('aria-hidden', false);
      }

      disableLoading(line) {
        const mainCartItems = document.getElementById('main-cart-items') || document.getElementById('CartDrawer-CartItems');
        mainCartItems?.classList.remove('cart__items--disabled');

        const cartItemElements = this.querySelectorAll(`#CartItem-${line} .loading__spinner`);
        const cartDrawerItemElements = this.querySelectorAll(`#CartDrawer-Item-${line} .loading__spinner`);

        cartItemElements.forEach((overlay) => overlay.classList.add('hidden'));
        cartDrawerItemElements.forEach((overlay) => overlay.classList.add('hidden'));
      }
  };
}

if (!customElements.get('cart-items')) {
  customElements.define('cart-items', window.CartItems);
}

if (!customElements.get('cart-note')) {
  customElements.define(
    'cart-note',
    class CartNote extends HTMLElement {
      constructor() {
        super();

        this.addEventListener(
          'input',
          debounce((event) => {
            const body = JSON.stringify({ note: event.target.value });
            fetch(`${routes.cart_update_url}`, { ...fetchConfig(), body }).then(() =>
              CartPerformance.measureFromEvent('note-update:user-action', event)
            );
          }, ON_CHANGE_DEBOUNCE_TIMER)
        );
      }
    }
  );
}
