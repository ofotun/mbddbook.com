/**
 * MbDD book store / retailer URLs for "Order now" buttons.
 *
 * Leave a format empty until its live product page exists. When empty, the
 * matching Order now control stays visible but disabled (no navigation, no
 * purchase analytics). When you set a URL, that control becomes an active
 * link with data-mbdd-purchase for book_purchase_click tracking.
 *
 * Keys: kindle | paperback | hardcover
 * See README.md ("Order now / store links").
 */
window.MBDD_STORE_LINKS = Object.freeze({
  /** Kindle eBook product URL (for example Amazon). */
  kindle: "",

  /** Paperback product URL. */
  paperback: "",

  /** Hardcover product URL. */
  hardcover: ""
});
