-- ----------------------------------------------------------------------------
-- suppliers.order_note — how the order actually gets placed, in her words.
--
-- order_method already records phone / email / rep, which is the shape of the
-- transaction. It does not record the thing a small venue actually needs to
-- remember: "rep stops by Thursdays", "ring before 10am", "email Dave, not the
-- general inbox". That detail is the difference between a supplier record that
-- is useful on a Tuesday morning and one that is merely tidy.
--
-- Kept separate from `contact` on purpose. contact is who you reach and how you
-- reach them — a phone number, an address. This is when and how the order goes
-- in. Folding the note into contact would mean neither field could be trusted
-- to hold what its name says, and contact is displayed on its own.
--
-- Free text with no structure, deliberately. A weekday enum would cover "rep
-- stops by Thursdays" and fail on "every other Tuesday", "first of the month"
-- and "whenever he's passing", all of which are real answers. CLAUDE.md's first
-- tenet is that the app never assumes the shape of the venue's relationships
-- with its vendors; a structured schedule field would be exactly that
-- assumption, one column further in.
--
-- Nullable: most suppliers will not need one.
-- ----------------------------------------------------------------------------
alter table public.suppliers
  add column order_note text;

comment on column public.suppliers.order_note is
  'Free-text detail about placing an order with this supplier, e.g. "Rep stops by Thursdays". Unstructured by design — real ordering arrangements do not fit an enum.';
