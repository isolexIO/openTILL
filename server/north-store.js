import 'dotenv/config';
import mysql from 'mysql2/promise';
// Separate small pool: durable attempt writes must not wait for a connection
// held by the caller's entity transaction when the main pool is saturated.
export const northStore=mysql.createPool({host:process.env.MYSQL_HOST||'127.0.0.1',port:Number(process.env.MYSQL_PORT||3306),user:process.env.MYSQL_USER,password:process.env.MYSQL_PASSWORD,database:process.env.MYSQL_DATABASE,waitForConnections:true,connectionLimit:2,queueLimit:100,charset:'utf8mb4',timezone:'Z'});
