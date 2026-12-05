-- Categorias do estoque (2026-12-05): the categories of each stock (Estoque and Estoque Administrativo), created, renamed
-- and deleted on the stock screen. The `icon` column of each material keeps the key of its category.
-- The portal also creates this table, and fills each stock's first list, by itself when it starts
-- (server/stockCategories.js); running this file is safe.
CREATE TABLE IF NOT EXISTS stock_categories (
  stock VARCHAR(10) NOT NULL,
  category_key VARCHAR(24) NOT NULL,
  label VARCHAR(60) NOT NULL,
  icon VARCHAR(40) NOT NULL,
  position INT NOT NULL DEFAULT 0,
  PRIMARY KEY (stock, category_key)
);
