IF OBJECT_ID(N'dbo.Application_Roles',N'U') IS NULL
CREATE TABLE dbo.Application_Roles (
 role_id SMALLINT IDENTITY PRIMARY KEY,
 role_name NVARCHAR(50) NOT NULL UNIQUE,
 is_enabled BIT NOT NULL DEFAULT 1
);
GO
IF NOT EXISTS (SELECT 1 FROM dbo.Application_Roles WHERE role_name=N'Admin')
INSERT dbo.Application_Roles(role_name) VALUES(N'Admin');
IF NOT EXISTS (SELECT 1 FROM dbo.Application_Roles WHERE role_name=N'Analyst')
INSERT dbo.Application_Roles(role_name) VALUES(N'Analyst');
IF NOT EXISTS (SELECT 1 FROM dbo.Application_Roles WHERE role_name=N'Underwriter')
INSERT dbo.Application_Roles(role_name) VALUES(N'Underwriter');
GO
IF OBJECT_ID(N'dbo.Application_Users',N'U') IS NULL
CREATE TABLE dbo.Application_Users (
 user_id BIGINT IDENTITY PRIMARY KEY,
 username NVARCHAR(200) NOT NULL UNIQUE,
 password_hash NVARCHAR(512) NOT NULL,
 display_name NVARCHAR(200) NULL,
 email NVARCHAR(320) NULL,
 is_active BIT NOT NULL DEFAULT 1,
 failed_login_count INT NOT NULL DEFAULT 0,
 locked_until DATETIME2 NULL,
 password_changed_at DATETIME2 NULL,
 created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
GO
IF OBJECT_ID(N'dbo.Application_User_Roles',N'U') IS NULL
CREATE TABLE dbo.Application_User_Roles (
 user_id BIGINT NOT NULL REFERENCES dbo.Application_Users(user_id),
 role_id SMALLINT NOT NULL REFERENCES dbo.Application_Roles(role_id),
 CONSTRAINT PK_Application_User_Roles PRIMARY KEY(user_id,role_id)
);
GO
IF OBJECT_ID(N'dbo.Application_Refresh_Tokens',N'U') IS NULL
CREATE TABLE dbo.Application_Refresh_Tokens (
 token_id BIGINT IDENTITY PRIMARY KEY,
 user_id BIGINT NOT NULL REFERENCES dbo.Application_Users(user_id),
 token_hash NVARCHAR(128) NOT NULL UNIQUE,
 expires_at DATETIME2 NOT NULL,
 revoked_at DATETIME2 NULL,
 created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
GO
