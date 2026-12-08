-- TDG's bill below its SUBTOTAL (8 Dec 2026): October 2026's bill credits "Less: Overpayment September 2026 SGA" between
-- the SUBTOTAL and the GRAND TOTAL. The lines answer to the SUBTOTAL; the adjustments are kept on the file row with their
-- own words. The same ALTERs run in ensureSga (worker.js) through addColumn.
ALTER TABLE sga_file ADD COLUMN subtotal REAL;
ALTER TABLE sga_file ADD COLUMN adjust_json TEXT;
