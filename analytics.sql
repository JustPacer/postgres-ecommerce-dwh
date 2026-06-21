-- =========================================================================
-- Analytical Layer & Business Intelligence Queries
-- Subject: Materialized Views, PL/pgSQL Refreshes, and Window Analytics
-- Target: PostgreSQL 16
-- =========================================================================

-- 1. MATERIALIZED VIEW: Monthly Category Revenue
-- Designed to aggregate high-level metrics for fast dashboard rendering.
DROP MATERIALIZED VIEW IF EXISTS mv_monthly_category_revenue;

CREATE MATERIALIZED VIEW mv_monthly_category_revenue AS
SELECT 
    d.year,
    d.month_number,
    d.month_name,
    p.category,
    ROUND(SUM(s.total_amount), 2) AS total_revenue,
    COUNT(DISTINCT s.sale_id) AS total_orders,
    SUM(s.quantity) AS total_items_sold,
    COUNT(DISTINCT s.user_key) AS unique_customers,
    ROUND(SUM(s.total_amount) / NULLIF(COUNT(DISTINCT s.sale_id), 0), 2) AS avg_check_amount
FROM fact_sales s
JOIN dim_products p ON s.product_key = p.product_key
JOIN dim_date d ON s.date_key = d.date_key
GROUP BY d.year, d.month_number, d.month_name, p.category
WITH DATA;

-- UNIQUE INDEX: Mandatory for CONCURRENT refresh operations
-- This allows updates to run in the background without locking read requests.
CREATE UNIQUE INDEX idx_mv_monthly_cat_rev 
ON mv_monthly_category_revenue (year, month_number, category);

-- 2. PL/pgSQL REFRESH FUNCTION
-- Wraps the MV refresh process in a safe PL/pgSQL function.
CREATE OR REPLACE FUNCTION refresh_mv_monthly_category_revenue()
RETURNS VOID AS $$
BEGIN
    RAISE NOTICE 'Starting concurrent refresh of mv_monthly_category_revenue at %', clock_timestamp();
    
    -- CONCURRENT refresh allows read operations to continue while updating
    REFRESH MATERIALIZED VIEW CONCURRENTLY mv_monthly_category_revenue;
    
    RAISE NOTICE 'Finished concurrent refresh of mv_monthly_category_revenue at %', clock_timestamp();
END;
$$ LANGUAGE plpgsql;

-- 3. HEAVY ANALYTICAL QUERY
-- Computes complex metrics (Cumulative Revenue, MoM, and YoY growth)
-- using CTEs (Common Table Expressions) and Advanced Window Functions.
-- This query demonstrates true OLAP analytical patterns.
WITH monthly_sales AS (
    -- Step 1: Pre-aggregate transactions by year/month/category
    SELECT 
        d.year,
        d.month_number,
        d.month_name,
        p.category,
        SUM(s.total_amount) AS revenue
    FROM fact_sales s
    JOIN dim_products p ON s.product_key = p.product_key
    JOIN dim_date d ON s.date_key = d.date_key
    GROUP BY d.year, d.month_number, d.month_name, p.category
),
windowed_sales AS (
    -- Step 2: Use window functions to calculate running totals and historical offsets
    SELECT
        year,
        month_number,
        month_name,
        category,
        revenue,
        -- Running Total (Cumulative Sales) per product category
        SUM(revenue) OVER (
            PARTITION BY category 
            ORDER BY year, month_number
        ) AS cumulative_revenue,
        -- Month-over-Month offset (1 month back)
        LAG(revenue, 1) OVER (
            PARTITION BY category 
            ORDER BY year, month_number
        ) AS prev_month_revenue,
        -- Year-over-Year offset (12 months back)
        LAG(revenue, 12) OVER (
            PARTITION BY category 
            ORDER BY year, month_number
        ) AS prev_year_revenue
    FROM monthly_sales
)
-- Step 3: Compute percentage growth rates and round outputs
SELECT
    year,
    month_name,
    category,
    ROUND(revenue, 2) AS monthly_revenue,
    ROUND(cumulative_revenue, 2) AS cumulative_revenue,
    
    -- MoM calculations
    ROUND(prev_month_revenue, 2) AS prev_month_revenue,
    ROUND(
        ((revenue - prev_month_revenue) / NULLIF(prev_month_revenue, 0)) * 100, 
        2
    ) AS mom_growth_percent,
    
    -- YoY calculations
    ROUND(prev_year_revenue, 2) AS prev_year_revenue,
    ROUND(
        ((revenue - prev_year_revenue) / NULLIF(prev_year_revenue, 0)) * 100, 
        2
    ) AS yoy_growth_percent
FROM windowed_sales
ORDER BY category, year, month_number;
