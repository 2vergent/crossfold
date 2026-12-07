import type { FastifyInstance } from 'fastify';

import { pool } from '../../db/pool.js';
import { ApiError, isUniqueViolation } from '../../errors.js';

interface CreateEmployeeBody {
  employeeNumber: string;
  firstName: string;
  lastName: string;
  email: string;
}

interface EmployeeRow {
  id: string;
  employeeNumber: string;
  firstName: string;
  lastName: string;
  email: string;
  createdAt: Date;
}

const employeeIdSchema = {
  type: 'string',
  pattern: '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$'
};

export function registerEmployeeRoutes(app: FastifyInstance): void {
  app.get('/api/v1/employees', async () => {
    const result = await pool.query<EmployeeRow>(
      `
        SELECT
          id,
          employee_number AS "employeeNumber",
          first_name AS "firstName",
          last_name AS "lastName",
          email,
          created_at AS "createdAt"
        FROM employees
        ORDER BY created_at DESC, employee_number ASC
        LIMIT 100
      `
    );

    return { employees: result.rows };
  });

  app.post<{ Body: CreateEmployeeBody }>(
    '/api/v1/employees',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['employeeNumber', 'firstName', 'lastName', 'email'],
          properties: {
            employeeNumber: { type: 'string', minLength: 1, maxLength: 64, pattern: '\\S' },
            firstName: { type: 'string', minLength: 1, maxLength: 100, pattern: '\\S' },
            lastName: { type: 'string', minLength: 1, maxLength: 100, pattern: '\\S' },
            email: { type: 'string', format: 'email', maxLength: 320 }
          }
        }
      }
    },
    async (request, reply) => {
      const body = request.body;

      try {
        const result = await pool.query<EmployeeRow>(
          `
            INSERT INTO employees (employee_number, first_name, last_name, email)
            VALUES ($1, $2, $3, $4)
            RETURNING
              id,
              employee_number AS "employeeNumber",
              first_name AS "firstName",
              last_name AS "lastName",
              email,
              created_at AS "createdAt"
          `,
          [
            body.employeeNumber.trim(),
            body.firstName.trim(),
            body.lastName.trim(),
            body.email.trim().toLowerCase()
          ]
        );

        return reply.code(201).send(result.rows[0]);
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new ApiError(409, 'An employee with that number or email already exists.');
        }

        throw error;
      }
    }
  );

  app.get<{ Params: { employeeId: string } }>(
    '/api/v1/employees/:employeeId',
    {
      schema: {
        params: {
          type: 'object',
          required: ['employeeId'],
          properties: { employeeId: employeeIdSchema }
        }
      }
    },
    async (request) => {
      const result = await pool.query<EmployeeRow>(
        `
          SELECT
            id,
            employee_number AS "employeeNumber",
            first_name AS "firstName",
            last_name AS "lastName",
            email,
            created_at AS "createdAt"
          FROM employees
          WHERE id = $1
        `,
        [request.params.employeeId]
      );
      const employee = result.rows[0];

      if (!employee) {
        throw new ApiError(404, 'Employee not found.');
      }

      return employee;
    }
  );
}
