CREATE TABLE population (
  jurisdiction_code TEXT NOT NULL,
  reference_date TEXT NOT NULL,
  male INTEGER NOT NULL,
  female INTEGER NOT NULL,
  population INTEGER NOT NULL,
  households INTEGER NOT NULL,
  PRIMARY KEY (jurisdiction_code, reference_date)
);
