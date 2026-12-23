# Royal T staff workspace

The current local staff navigation includes Shipments, Receipts, Payments and Profit / Loss. Vendors is no longer shown. Existing vendor records, declared values, shipments and payment history are retained.

Shipment forms use **Per KG (INR)** and a display-only **Total Value (INR) = Per KG × Weight**. Calculations round to paise; weight supports three decimal places. Historical shipments without Per KG show Not set until staff enters the rate. An old declared value is never interpreted as a rate.

**Receipts** lists every shipment, independent of booking/tracking status, with a Received/Pending dropdown. Saving receipt status preserves the shipment and its other details.

**Payments** also lists every shipment. Record payment opens a reference-number dropdown, with Load more references for paginated lists. Choosing a reference fills read-only customer, destination, Per KG, weight and Total Value fields. Staff enters payment amount and manual margin; Difference amount is calculated as Total Value minus that payment amount. Paid/Pending/Refunded, booking date, method, transaction reference and comments are retained. Editing updates the same payment, and previous charge fields remain stored for historical entries.

**Profit / Loss** groups the saved manual margins by reference and supports an inclusive From/To filter on payment booking dates. Positive grouped margins are profit, negative margins are loss, and Total margin is their net sum. All saved payment statuses contribute their recorded margin; a refund is not automatically negated a second time. Historical payment margins remain included when no new manual margin exists.

Loading uses one centered, transparent circle of animated dots with no percentage. Dialog headers stay visible while scrolling, and clicking outside a dialog closes it.

For isolated local use, set LOCAL_STAFF_PREVIEW=true in the ignored .env file and run node --env-file-if-exists=.env server.mjs. Local data is stored in the ignored preview/staff-store.json. Local SQL migrations are prepared and tested in an isolated PostgreSQL engine, not applied to the hosted database. No deploy or GitHub push is part of this update.

Open `/internal` in the existing website. Staff sign in with invited email/password accounts using Supabase Auth. Public registration and the former first-visitor setup flow are disabled. Administrators can invite staff or admins; the first administrator, royaltservices360@gmail.com, is provisioned and can set a password using its private activation link. See [SUPABASE.md](SUPABASE.md).

The dashboard shows total shipments, pending bookings, in-transit shipments, delivered shipments, exceptions and recent enquiries. Shipments and customers use server-side search/pagination; enquiries can be filtered by status. Staff can create requests, turn a quote into a shipment, edit package/sender/receiver information, set a courier and tracking number, add confirmed public tracking events and keep private notes/activity history.

Customer records include contact/company/billing fields and a shipment history. Charges and payments record shipping cost, customer selling price, paid/pending/refunded entries and outstanding amounts. This is a ledger, not a payment gateway or GST invoicing integration. Only essential PDFs up to 2 MB are accepted for labels, invoices, pickup papers, proof of delivery or other shipment documents. Downloads use private Storage and signed links that expire after 60 seconds.

Contact forms, quote/booking requests, pickups and assistant support issues are stored in the Enquiries queue. Booking and pickup requests also create an internal shipment reference. Carrier booking is never automatic. Public tracking reads cached status/event data and excludes customer contacts, addresses, financial information and private notes. Courier tracking requires approved credentials, and the protected cron endpoint must be configured with your external scheduler account.

Supabase is the only production database. The old `data/internal-store.json` model is retained as a migration source, excluded from Git and public output. Its staff passwords and sessions are not imported to Auth. Explicit `LEGACY_BACKEND=true` is available only on the local server for legacy development; Vercel ignores it. No source records have been deleted or migrated remotely during the current implementation.

Local PostgreSQL and DOM tests cover access policies, request/event deduplication, staff authorization and the main dashboard workflows. Hosted Auth, data operations and PDF Storage passed 32 live API assertions. Invitations use private activation links rather than automated email. Courier credentials and the external hourly job still require configuration; see SUPABASE.md.

Shipment and payment dialogs keep their header and Close button pinned at the top while their content scrolls.

Profit / Loss also shows Cost per reference and Total Cost. Cost sums saved payment amounts in the selected payment-date range; Margin remains the saved manual margin. Staff dropdowns use the shared themed popup, and Profit / Loss dates use a calendar that toggles on click and closes on selection, Escape or an outside click.
