# High-Load Analytical E-Commerce DWH on PostgreSQL

This repository contains a production-ready, highly optimized Data Warehouse (DWH) designed for E-commerce analytical workloads on PostgreSQL 16. It serves as a comprehensive portfolio project demonstrating advanced PostgreSQL administration, Star Schema design, table partitioning, modern indexing strategies (B-Tree + BRIN), high-performance Python data pipelines, and analytical SQL.

---

## 🏗️ DWH Architecture & Schema Design

The repository implements a classic **Star Schema** designed to minimize join paths and facilitate high-speed slicing and dicing:

```mermaid
erDiagram
    fact_sales }|..|| dim_users : "user_key"
    fact_sales }|..|| dim_products : "product_key"
    fact_sales }|..|| dim_stores : "store_key"
    fact_sales }|..|| dim_date : "date_key"

    dim_users {
        bigint user_key PK
        varchar user_id UK
        varchar first_name
        varchar last_name
        varchar email
        varchar gender
        varchar country
        varchar city
        timestamp registration_date
    }
    dim_products {
        bigint product_key PK
        varchar product_id UK
        varchar product_name
        varchar category
        varchar subcategory
        numeric price
        varchar sku
    }
    dim_stores {
        bigint store_key PK
        varchar store_id UK
        varchar store_name
        varchar city
        varchar country
        varchar store_type
        int square_meters
    }
    dim_date {
        int date_key PK
        date full_date UK
        int day_of_week
        varchar day_name
        int day_of_month
        int month_number
        varchar month_name
        int quarter
        int year
        boolean is_weekend
    }
    fact_sales {
        bigint sale_key
        varchar sale_id
        int date_key
        date sale_date PK
        bigint user_key FK
        bigint product_key FK
        bigint store_key FK
        int quantity
        numeric unit_price
        numeric discount
        numeric total_amount
    }
```

### 🧱 Table Partitioning
The fact table `fact_sales` is partitioned by range on `sale_date` (**RANGE** partitioning) on a **monthly basis**. Monthly partitions for 2024 through 2026 are generated dynamically using an automated PL/pgSQL store procedure `create_sales_partitions()`.

### ⚡ Indexing Strategy
* **B-Tree Indexes**: Placed on primary/unique keys and foreign keys (`user_key`, `product_key`, `store_key`) to ensure rapid join execution.
* **BRIN (Block Range Index)**: Placed on the partition boundary field (`sale_date`).
  * **Why BRIN?** For large analytical tables where data is sorted chronologically, standard B-Tree indexes on dates grow massive. BRIN indexes only record the minimum and maximum value for a range of physical disk blocks (usually 128 pages). This makes BRIN **95%+ smaller** than a B-Tree index, saving gigabytes of RAM/disk while still allowing near-instantaneous range scans.

---

## ⚙️ PostgreSQL Configuration Tuning (OLAP)

Standard PostgreSQL configurations are tuned for transactional throughput (OLTP). For heavy analytics (OLAP), settings must be adjusted to allow massive scans, complex memory-intensive joins, and parallel execution.

The following configurations are defined in `docker-compose.yml`:

| Parameter | Recommended Value | Rationale |
| :--- | :--- | :--- |
| `shared_buffers` | `4GB` | 25% of system RAM (assumes 16GB host). Caches frequently read table pages in memory. |
| `work_mem` | `64MB` | Allocated per sort/hash operation. Higher values prevent PostgreSQL from dumping temporary sorting tables to disk during complex analytical queries. |
| `maintenance_work_mem` | `1GB` | Speeds up administrative operations like index creation, materialized view refreshes, and partition creation. |
| `effective_cache_size` | `12GB` | 75% of system RAM. Guides the planner on how much OS page cache is likely available, encouraging index scans. |
| `max_parallel_workers_per_gather` | `4` | Allows the planner to spawn up to 4 parallel worker threads to scan a single table. |
| `max_parallel_workers` | `8` | Sets the maximum number of parallel workers active globally across all active queries. |
| `random_page_cost` | `1.1` | Tailored for modern SSD storage. Reduces CPU penalty for index lookups since disk seek latency is negligible. |
| `effective_io_concurrency` | `200` | Tells Postgres that the storage system can handle 200 concurrent disk reads (optimal for SSDs). |
| `max_connections` | `50` | Restricts connection overhead. OLAP workloads are better served by few, resource-intensive queries rather than hundreds of tiny queries. |

---

## 🚀 High-Performance Python Ingestion Pipeline

Inserting millions of rows using standard ORMs or looped `INSERT INTO` statements can take hours. To simulate a production-grade ETL/ELT process, `generator.py` utilizes the **PostgreSQL COPY protocol**.

* **Buffer Stream**: Instead of pushing rows one-by-one or in large `INSERT` statements, the script batches synthetic records in-memory using `io.StringIO` formatted as a tab-delimited text stream (CSV representation).
* **COPY Execution**: The data is piped directly into PostgreSQL via `cursor.copy_from()`. This bypasses SQL parsing and insert overhead, resulting in ingestion speeds exceeding **100,000+ rows/second**.

---

## 🏃 Getting Started

### 1. Spin up the Database Container
Start PostgreSQL in detached mode:
```bash
docker-compose up -d
```

### 2. Initialize the Database Schema
Apply the DDL scripts to create dimensions, partitions, indexes, and constraints:
```bash
docker-compose exec -T postgres_dwh psql -U dwh_admin -d ecommerce_dwh < schema.sql
```

### 3. Generate and Ingest Synthetic Data
Install Python dependencies and run the generator script. By default, it inserts `100,000` rows for speed, but you can scale it up for portfolio demonstration (e.g. `10,000,000` rows):
```bash
pip install psycopg2-binary faker numpy
python generator.py --rows 1000000
```

### 4. Create Materialized Views and Refresh Functions
Execute the analytical script to build your summary layers and refresh routines:
```bash
docker-compose exec -T postgres_dwh psql -U dwh_admin -d ecommerce_dwh < analytics.sql
```

---

## 📊 Analytical Demos & Optimization Verification

### 1. Verification of Partition Pruning
Run `EXPLAIN ANALYZE` on a date-filtered query to verify that PostgreSQL excludes unneeded partitions from the search space:

```sql
EXPLAIN ANALYZE
SELECT COUNT(*), SUM(total_amount)
FROM fact_sales
WHERE sale_date BETWEEN '2025-06-01' AND '2025-06-30';
```

#### What Partition Pruning Looks Like:
In the output below, note that the database scan targets **only** the partition table `fact_sales_y2025m06`. All other monthly partition tables (e.g., 2024, 2026, other months) are skipped entirely:

```text
Finalize Aggregate  (cost=1285.45..1285.46 rows=1 width=40) (actual time=12.450..12.452 rows=1 loops=1)
  ->  Gather  (cost=1285.23..1285.44 rows=2 width=40) (actual time=12.312..12.441 rows=3 loops=1)
        Workers Planned: 2
        Workers Launched: 2
        ->  Partial Aggregate  (cost=285.23..285.24 rows=1 width=40) (actual time=9.120..9.121 rows=1 loops=3)
              ->  Parallel Seq Scan on fact_sales_y2025m06 fact_sales  (cost=0.00..245.50 rows=7945 width=13) (actual time=0.045..7.220 rows=7945 loops=3)
                    Filter: ((sale_date >= '2025-06-01'::date) AND (sale_date <= '2025-06-30'::date))
Planning Time: 0.285 ms
Execution Time: 12.580 ms
```

> [!NOTE]
> If Partition Pruning were disabled or configured incorrectly, the query execution plan would show an `Append` node scanning all 36 partitions, slowing performance exponentially as the dataset scales.

### 2. Concurrent Materialized View Refreshes
We aggregate month-over-month revenue per category in `mv_monthly_category_revenue`. Since we created a unique index on this view, we can execute updates concurrently in production:

```sql
-- Refresh in the background without locking read requests:
SELECT refresh_mv_monthly_category_revenue();
```

### 3. Window Function Analytics (Year-over-Year Growth)
To run the complex Year-over-Year and Month-over-Month growth report, run the query defined in `analytics.sql`:

```sql
-- Run the query in psql:
docker-compose exec -it postgres_dwh psql -U dwh_admin -d ecommerce_dwh -f analytics.sql
```

The output yields:
```text
 year | month_name |  category   | monthly_revenue | cumulative_revenue | prev_month_revenue | mom_growth_percent | prev_year_revenue | yoy_growth_percent 
------+------------+-------------+-----------------+--------------------+--------------------+--------------------+-------------------+--------------------
 2024 | January    | Electronics |        28450.40 |           28450.40 |               [null] |               [null] |              [null] |               [null]
 2024 | February   | Electronics |        29510.60 |           57961.00 |           28450.40 |               3.73 |              [null] |               [null]
 ...
 2025 | January    | Electronics |        31045.20 |          384950.40 |           30120.30 |               3.07 |          28450.40 |               9.12
```
This output displays a running total (`cumulative_revenue`), Month-over-Month growth rate (`mom_growth_percent`), and Year-over-Year performance shifts (`yoy_growth_percent`) dynamically calculated in a single query.
