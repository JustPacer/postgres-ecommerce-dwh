#!/usr/bin/env python3
"""
PostgreSQL E-commerce DWH Data Generator
Uses Faker, NumPy, and psycopg2 to generate and bulk-insert realistic synthetic data.
Optimized using the COPY protocol (via io.StringIO) for maximum load performance.
"""

import sys
import io
import time
import random
import argparse
from datetime import datetime, date, timedelta
import psycopg2
from psycopg2 import extras
from faker import Faker

# Initialize Faker
fake = Faker('en_US')

# Constants for default scale
DEFAULT_DB_CONN = "host=127.0.0.1 port=5435 dbname=ecommerce_dwh user=dwh_admin password=dwh_secure_pass_2026"
NUM_USERS = 10000
NUM_PRODUCTS = 500
NUM_STORES = 20
START_DATE = date(2024, 1, 1)
END_DATE = date(2026, 12, 31)

# Product category mapping for realistic products
PRODUCT_CATEGORIES = {
    "Electronics": {
        "subcategories": ["Smartphones", "Laptops", "Audio", "Smart Home", "Accessories"],
        "price_range": (15.00, 1500.00)
    },
    "Apparel": {
        "subcategories": ["Men's Wear", "Women's Wear", "Footwear", "Sportswear", "Accessories"],
        "price_range": (10.00, 200.00)
    },
    "Home & Kitchen": {
        "subcategories": ["Cookware", "Small Appliances", "Furniture", "Bedding", "Decor"],
        "price_range": (20.00, 800.00)
    },
    "Books & Media": {
        "subcategories": ["Fiction", "Non-Fiction", "Self-Help", "E-books", "Vinyl Records"],
        "price_range": (5.00, 50.00)
    },
    "Beauty & Health": {
        "subcategories": ["Skincare", "Makeup", "Haircare", "Supplements", "Fitness Gear"],
        "price_range": (8.00, 300.00)
    }
}

STORES = [
    ("Flagship Store NYC", "New York", "USA", "Retail Store", 1200),
    ("Silicon Valley Store", "San Jose", "USA", "Retail Store", 800),
    ("London Central Store", "London", "UK", "Retail Store", 950),
    ("Tokyo Shibuya Store", "Tokyo", "Japan", "Retail Store", 600),
    ("Berlin Mitte Store", "Berlin", "Germany", "Retail Store", 750),
    ("Paris Marais Store", "Paris", "France", "Retail Store", 550),
    ("Toronto Core Store", "Toronto", "Canada", "Retail Store", 700),
    ("Sydney CBD Store", "Sydney", "Australia", "Retail Store", 650),
    ("E-Commerce Web Portal", "Chicago", "USA", "Online", None),
    ("Mobile App Store", "Chicago", "USA", "Online", None),
    ("Amazon Partner Channel", "Seattle", "USA", "Online", None),
    ("eBay Partner Channel", "San Jose", "USA", "Online", None),
]

def get_connection(conn_str):
    try:
        conn = psycopg2.connect(conn_str)
        return conn
    except Exception as e:
        print(f"Error connecting to database: {e}")
        print("Please ensure your PostgreSQL Docker container is running.")
        sys.exit(1)

def seed_dimensions(conn):
    print("--- Seeding Dimension Tables ---")
    cur = conn.cursor()

    # 1. Dim Stores
    print(f"Seeding {len(STORES)} stores...")
    cur.execute("TRUNCATE dim_stores CASCADE;")
    store_insert_query = """
        INSERT INTO dim_stores (store_id, store_name, city, country, store_type, square_meters)
        VALUES (%s, %s, %s, %s, %s, %s);
    """
    for i, s in enumerate(STORES):
        store_id = f"STR{str(i+1).zfill(3)}"
        cur.execute(store_insert_query, (store_id, s[0], s[1], s[2], s[3], s[4]))
    conn.commit()

    # 2. Dim Products
    print(f"Seeding {NUM_PRODUCTS} products...")
    cur.execute("TRUNCATE dim_products CASCADE;")
    
    product_buffer = io.StringIO()
    product_keys_cache = [] # To store details for generating fact sales
    
    for i in range(1, NUM_PRODUCTS + 1):
        product_id = f"PROD{str(i).zfill(5)}"
        category = random.choice(list(PRODUCT_CATEGORIES.keys()))
        sub_cat_info = PRODUCT_CATEGORIES[category]
        subcategory = random.choice(sub_cat_info["subcategories"])
        price = round(random.uniform(*sub_cat_info["price_range"]), 2)
        sku = f"{category[:3].upper()}-{subcategory[:3].upper()}-{random.randint(1000, 9999)}"
        product_name = f"{fake.word().capitalize()} {subcategory} {sku}"
        
        # product_id | product_name | category | subcategory | price | sku
        product_buffer.write(f"{product_id}\t{product_name}\t{category}\t{subcategory}\t{price}\t{sku}\n")
        product_keys_cache.append((i, price)) # Key is sequential index starting at 1
        
    product_buffer.seek(0)
    cur.copy_from(product_buffer, 'dim_products', columns=('product_id', 'product_name', 'category', 'subcategory', 'price', 'sku'))
    conn.commit()

    # 3. Dim Users
    print(f"Seeding {NUM_USERS} users...")
    cur.execute("TRUNCATE dim_users CASCADE;")
    
    user_buffer = io.StringIO()
    genders = ['Male', 'Female', 'Non-binary', 'Prefer not to say']
    countries = ['USA', 'UK', 'Germany', 'France', 'Japan', 'Canada', 'Australia']
    
    for i in range(1, NUM_USERS + 1):
        user_id = f"USR{str(i).zfill(8)}"
        gender = random.choices(genders, weights=[45, 45, 8, 2], k=1)[0]
        if gender == 'Male':
            first_name = fake.first_name_male()
        elif gender == 'Female':
            first_name = fake.first_name_female()
        else:
            first_name = fake.first_name()
        last_name = fake.last_name()
        email = f"{first_name.lower()}.{last_name.lower()}@{fake.free_email_domain()}"
        country = random.choices(countries, weights=[40, 15, 10, 10, 10, 10, 5], k=1)[0]
        city = fake.city()
        reg_date = fake.date_time_between(start_date='-2y', end_date='now', tzinfo=None).strftime('%Y-%m-%d %H:%M:%S')
        
        # user_id | first_name | last_name | email | gender | country | city | registration_date
        user_buffer.write(f"{user_id}\t{first_name}\t{last_name}\t{email}\t{gender}\t{country}\t{city}\t{reg_date}\n")
        
    user_buffer.seek(0)
    cur.copy_from(user_buffer, 'dim_users', columns=('user_id', 'first_name', 'last_name', 'email', 'gender', 'country', 'city', 'registration_date'))
    conn.commit()

    # 4. Dim Date
    print("Seeding calendar dimension (dim_date)...")
    cur.execute("TRUNCATE dim_date CASCADE;")
    
    date_buffer = io.StringIO()
    curr = START_DATE
    while curr <= END_DATE:
        date_key = int(curr.strftime('%Y%m%d'))
        full_date = curr.strftime('%Y-%m-%d')
        day_of_week = curr.isoweekday()
        day_name = curr.strftime('%A')
        day_of_month = curr.day
        month_number = curr.month
        month_name = curr.strftime('%B')
        quarter = (curr.month - 1) // 3 + 1
        year = curr.year
        is_weekend = 'true' if day_of_week in [6, 7] else 'false'
        
        # date_key | full_date | day_of_week | day_name | day_of_month | month_number | month_name | quarter | year | is_weekend
        date_buffer.write(f"{date_key}\t{full_date}\t{day_of_week}\t{day_name}\t{day_of_month}\t{month_number}\t{month_name}\t{quarter}\t{year}\t{is_weekend}\n")
        curr += timedelta(days=1)
        
    date_buffer.seek(0)
    cur.copy_from(date_buffer, 'dim_date', columns=('date_key', 'full_date', 'day_of_week', 'day_name', 'day_of_month', 'month_number', 'month_name', 'quarter', 'year', 'is_weekend'))
    conn.commit()
    print("Dimensions successfully loaded.")
    return product_keys_cache

def seed_facts(conn, product_cache, total_sales_target):
    print(f"\n--- Seeding Fact Table (fact_sales) with target: {total_sales_target:,} records ---")
    cur = conn.cursor()
    
    # We generate dates progressively to ensure physical storage ordering.
    # This aligns perfectly with the BRIN index, creating highly clustered blocks.
    delta_days = (END_DATE - START_DATE).days
    sales_per_day = total_sales_target // delta_days
    
    print(f"Average sales per day: {sales_per_day}")
    
    batch_size = 50000
    rows_generated = 0
    start_time = time.time()
    
    # Setup data generation buffer
    buffer = io.StringIO()
    
    # To track generated identities
    sale_key_counter = 1
    
    current_date = START_DATE
    while current_date <= END_DATE:
        # Vary sales volume slightly depending on the day of week (weekends get higher volume)
        day_of_week = current_date.isoweekday()
        volume_factor = 1.3 if day_of_week in [6, 7] else 0.95
        daily_target = int(sales_per_day * volume_factor * random.uniform(0.85, 1.15))
        
        date_key = int(current_date.strftime('%Y%m%d'))
        sale_date_str = current_date.strftime('%Y-%m-%d')
        
        for _ in range(daily_target):
            sale_id = f"TXN-{current_date.year}-{random.randint(100000, 999999)}"
            user_key = random.randint(1, NUM_USERS)
            
            # Select random product and price from cache
            product_key, unit_price = random.choice(product_cache)
            store_key = random.randint(1, len(STORES))
            
            quantity = random.choices([1, 2, 3, 4, 5], weights=[60, 25, 10, 3, 2])[0]
            
            # Discounts: 0% is common (70%), or 5-30%
            discount = random.choices(
                [0.0, 5.0, 10.0, 15.0, 20.0, 30.0], 
                weights=[70, 10, 8, 5, 5, 2], 
                k=1
            )[0]
            
            total_amount = round((quantity * unit_price) * (1.0 - (discount / 100.0)), 2)
            
            # Write to CSV in-memory buffer
            # Schema columns: sale_key | sale_id | date_key | sale_date | user_key | product_key | store_key | quantity | unit_price | discount | total_amount
            buffer.write(f"{sale_key_counter}\t{sale_id}\t{date_key}\t{sale_date_str}\t{user_key}\t{product_key}\t{store_key}\t{quantity}\t{unit_price}\t{discount}\t{total_amount}\n")
            
            sale_key_counter += 1
            rows_generated += 1
            
            # Check if buffer batch size is reached
            if rows_generated % batch_size == 0:
                buffer.seek(0)
                cur.copy_from(
                    buffer, 
                    'fact_sales', 
                    columns=('sale_key', 'sale_id', 'date_key', 'sale_date', 'user_key', 'product_key', 'store_key', 'quantity', 'unit_price', 'discount', 'total_amount')
                )
                conn.commit()
                
                # Reset buffer
                buffer.close()
                buffer = io.StringIO()
                
                elapsed = time.time() - start_time
                rate = rows_generated / elapsed
                print(f"Loaded {rows_generated:,} / {total_sales_target:,} rows ({rate:.1f} rows/sec)...")
        
        current_date += timedelta(days=1)
        
    # Flush remaining data in the buffer
    if rows_generated % batch_size != 0:
        buffer.seek(0)
        cur.copy_from(
            buffer, 
            'fact_sales', 
            columns=('sale_key', 'sale_id', 'date_key', 'sale_date', 'user_key', 'product_key', 'store_key', 'quantity', 'unit_price', 'discount', 'total_amount')
        )
        conn.commit()
        
    buffer.close()
    elapsed = time.time() - start_time
    rate = rows_generated / elapsed
    print(f"\nCompleted! Generated and loaded {rows_generated:,} sales facts in {elapsed:.2f} seconds.")
    print(f"Overall loading speed: {rate:.1f} rows/sec.")

def main():
    parser = argparse.ArgumentParser(description="Synthetic DWH Data Generator")
    parser.add_argument("--conn", default=DEFAULT_DB_CONN, help="Database connection string")
    parser.add_argument("--rows", type=int, default=100000, help="Target number of rows for fact_sales (e.g. 100000 for test, 10000000 for full load)")
    parser.add_argument("--only-dims", action="store_true", help="Only seed dimensions, skip fact table generation")
    args = parser.parse_args()

    print(f"Connecting to: {args.conn.split('password=')[0]}password=*****")
    conn = get_connection(args.conn)
    
    try:
        # Seed dimensions and retrieve product cache
        product_cache = seed_dimensions(conn)
        
        if not args.only_dims:
            # Seed fact table using the fast COPY pipeline
            seed_facts(conn, product_cache, args.rows)
            
    except Exception as e:
        print(f"\nError occurred: {e}")
        conn.rollback()
    finally:
        conn.close()
        print("Database connection closed.")

if __name__ == "__main__":
    main()
