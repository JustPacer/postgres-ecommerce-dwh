-- ==========================================
-- DWH Schema Initialization Script
-- Subject: High-Load Analytical E-commerce DWH
-- Target: PostgreSQL 16
-- ==========================================

-- Clean up existing structures (if any)
DROP TABLE IF EXISTS fact_sales CASCADE;
DROP TABLE IF EXISTS dim_users CASCADE;
DROP TABLE IF EXISTS dim_products CASCADE;
DROP TABLE IF EXISTS dim_stores CASCADE;
DROP TABLE IF EXISTS dim_date CASCADE;
DROP PROCEDURE IF EXISTS create_sales_partitions;

-- 1. DIMENSION: Users
CREATE TABLE dim_users (
    user_key BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id VARCHAR(50) NOT NULL UNIQUE,
    first_name VARCHAR(100) NOT NULL,
    last_name VARCHAR(100) NOT NULL,
    email VARCHAR(150) NOT NULL,
    gender VARCHAR(20),
    country VARCHAR(100) NOT NULL,
    city VARCHAR(100) NOT NULL,
    registration_date TIMESTAMP WITH TIME ZONE NOT NULL,
    status VARCHAR(20) DEFAULT 'Active'
);

-- B-Tree indexes for fast point-lookups and user demographic slicing
CREATE INDEX idx_dim_users_city_country ON dim_users (country, city);
CREATE INDEX idx_dim_users_registration ON dim_users (registration_date);

-- 2. DIMENSION: Products
CREATE TABLE dim_products (
    product_key BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    product_id VARCHAR(50) NOT NULL UNIQUE,
    product_name VARCHAR(255) NOT NULL,
    category VARCHAR(100) NOT NULL,
    subcategory VARCHAR(100),
    price NUMERIC(12, 2) NOT NULL,
    sku VARCHAR(50) NOT NULL
);

-- B-Tree indexes for hierarchical slicing of products
CREATE INDEX idx_dim_products_category ON dim_products (category, subcategory);

-- 3. DIMENSION: Stores
CREATE TABLE dim_stores (
    store_key BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    store_id VARCHAR(50) NOT NULL UNIQUE,
    store_name VARCHAR(100) NOT NULL,
    city VARCHAR(100) NOT NULL,
    country VARCHAR(100) NOT NULL,
    store_type VARCHAR(50) NOT NULL, -- 'Online', 'Retail Store', 'App Store'
    square_meters INT
);

-- B-Tree index for regional sales analysis
CREATE INDEX idx_dim_stores_geo ON dim_stores (country, city);

-- 4. DIMENSION: Date (Time-Intelligence Calendar)
CREATE TABLE dim_date (
    date_key INT PRIMARY KEY, -- Format: YYYYMMDD
    full_date DATE NOT NULL UNIQUE,
    day_of_week INT NOT NULL, -- 1 (Monday) to 7 (Sunday)
    day_name VARCHAR(15) NOT NULL,
    day_of_month INT NOT NULL,
    month_number INT NOT NULL, -- 1 to 12
    month_name VARCHAR(15) NOT NULL,
    quarter INT NOT NULL, -- 1 to 4
    year INT NOT NULL,
    is_weekend BOOLEAN NOT NULL
);

-- Indexes on Calendar Dimension to support date range grouping
CREATE INDEX idx_dim_date_year_month ON dim_date (year, month_number);

-- 5. FACT TABLE: Sales (Partitioned by RANGE on sale_date)
-- Note: PostgreSQL requires that the partition key (sale_date) be part of the Primary Key constraint.
CREATE TABLE fact_sales (
    sale_key BIGINT NOT NULL,
    sale_id VARCHAR(50) NOT NULL,
    date_key INT NOT NULL,
    sale_date DATE NOT NULL,
    user_key BIGINT NOT NULL,
    product_key BIGINT NOT NULL,
    store_key BIGINT NOT NULL,
    quantity INT NOT NULL CHECK (quantity > 0),
    unit_price NUMERIC(12, 2) NOT NULL CHECK (unit_price >= 0),
    discount NUMERIC(5, 2) NOT NULL DEFAULT 0.00 CHECK (discount >= 0 AND discount <= 100),
    total_amount NUMERIC(12, 2) NOT NULL CHECK (total_amount >= 0),
    PRIMARY KEY (sale_key, sale_date)
) PARTITION BY RANGE (sale_date);

-- =========================================================================
-- Partitioning Automation
-- Creates monthly partitions dynamically for a range of years.
-- =========================================================================
CREATE OR REPLACE PROCEDURE create_sales_partitions(start_year INT, end_year INT)
LANGUAGE plpgsql AS $$
DECLARE
    cur_year INT;
    cur_month INT;
    partition_name TEXT;
    start_date DATE;
    end_date DATE;
BEGIN
    FOR cur_year IN start_year..end_year LOOP
        FOR cur_month IN 1..12 LOOP
            partition_name := format('fact_sales_y%sm%s', cur_year, lpad(cur_month::text, 2, '0'));
            start_date := make_date(cur_year, cur_month, 1);
            end_date := start_date + INTERVAL '1 month';
            
            EXECUTE format(
                'CREATE TABLE IF NOT EXISTS %I PARTITION OF fact_sales FOR VALUES FROM (%L) TO (%L)',
                partition_name, start_date, end_date
            );
        END LOOP;
    END LOOP;
END;
$$;

-- Pre-generate partitions from 2024 to 2026
CALL create_sales_partitions(2024, 2026);

-- =========================================================================
-- Reference Constraints and Indexing Strategy
-- =========================================================================

-- In PostgreSQL, foreign keys can be defined on partitioned tables
ALTER TABLE fact_sales ADD CONSTRAINT fk_sales_user FOREIGN KEY (user_key) REFERENCES dim_users (user_key);
ALTER TABLE fact_sales ADD CONSTRAINT fk_sales_product FOREIGN KEY (product_key) REFERENCES dim_products (product_key);
ALTER TABLE fact_sales ADD CONSTRAINT fk_sales_store FOREIGN KEY (store_key) REFERENCES dim_stores (store_key);
ALTER TABLE fact_sales ADD CONSTRAINT fk_sales_date FOREIGN KEY (date_key) REFERENCES dim_date (date_key);

-- Standard B-Tree indexes on foreign keys to support fast joins
CREATE INDEX idx_fact_sales_user_key ON fact_sales (user_key);
CREATE INDEX idx_fact_sales_product_key ON fact_sales (product_key);
CREATE INDEX idx_fact_sales_store_key ON fact_sales (store_key);

-- BRIN (Block Range Index) for optimized ranges on ordered date columns.
-- This saves massive disk space compared to B-Tree, as it only indexes blocks (groups of pages).
-- It is perfect for DWH where data is inserted chronologically.
CREATE INDEX idx_fact_sales_date_brin ON fact_sales USING brin (sale_date);
