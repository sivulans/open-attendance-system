-- Schema awal untuk data yang boleh dipindahkan, sebelum migrasi rutin aplikasi.
CREATE TABLE tenants(id INTEGER PRIMARY KEY,name TEXT NOT NULL UNIQUE,code TEXT NOT NULL UNIQUE,lat REAL NOT NULL,lon REAL NOT NULL,radius INTEGER NOT NULL);

CREATE TABLE departments(id INTEGER PRIMARY KEY,tenant_id INTEGER NOT NULL,name TEXT NOT NULL, UNIQUE(tenant_id,name));

CREATE TABLE positions(id INTEGER PRIMARY KEY,tenant_id INTEGER NOT NULL,name TEXT NOT NULL, UNIQUE(tenant_id,name));

CREATE TABLE shifts(id INTEGER PRIMARY KEY,tenant_id INTEGER NOT NULL,name TEXT NOT NULL,start_time TEXT NOT NULL,end_time TEXT NOT NULL,grace_minutes INTEGER NOT NULL DEFAULT 0, break_start_time TEXT, break_end_time TEXT, UNIQUE(tenant_id,name));

CREATE TABLE locations(id INTEGER PRIMARY KEY,tenant_id INTEGER NOT NULL,name TEXT NOT NULL,lat REAL NOT NULL,lon REAL NOT NULL,radius INTEGER NOT NULL,active INTEGER NOT NULL DEFAULT 1);

CREATE TABLE company_units(
    id INTEGER PRIMARY KEY,tenant_id INTEGER NOT NULL,name TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL,
    UNIQUE(tenant_id,name)
  );

CREATE TABLE contract_companies(
    id INTEGER PRIMARY KEY,tenant_id INTEGER NOT NULL,name TEXT NOT NULL,
    UNIQUE(tenant_id,name)
  );

CREATE TABLE account_roles(
    tenant_id INTEGER NOT NULL,code TEXT NOT NULL,label TEXT NOT NULL,
    access_level TEXT NOT NULL CHECK(access_level IN ('admin','leader','gm','employee')),
    protected INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(tenant_id,code), UNIQUE(tenant_id,label COLLATE NOCASE)
  );

CREATE TABLE users(id INTEGER PRIMARY KEY,tenant_id INTEGER NOT NULL,username TEXT NOT NULL,password_hash TEXT NOT NULL,role TEXT NOT NULL,display_name TEXT NOT NULL, employee_number TEXT, department_id INTEGER, position_id INTEGER, shift_id INTEGER, location_id INTEGER, active INTEGER NOT NULL DEFAULT 1, archived_at TEXT, break_enabled INTEGER NOT NULL DEFAULT 0, leader_id INTEGER, company_unit_id INTEGER,UNIQUE(tenant_id,username));

CREATE TABLE account_role_setup(
    tenant_id INTEGER PRIMARY KEY,master_admin_id INTEGER NOT NULL,created_at TEXT NOT NULL
  );
