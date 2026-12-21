const Company = require('../models/companyModel');
const Employee = require('../models/employeeModel');

// Which company's products a signed-in brand account or staff member may see.
//   allowed: false  — not a brand/staff session (e.g. an app user)
//   companyId: null — every company (the platform super admin)
//   canWrite        — the company account itself, or a Supervisor
//   isSuper         — the platform super admin: sees every company, but
//                     changes nothing that belongs to one (user, 2026-12-21:
//                     a company's products and services are changed only by
//                     its own Supervisor)
const resolveCompanyScope = async (req: any) => {
    if (req.user?.actorKind === 'Company') {
        const company = await Company.findById(req.user.id).select('role');
        if (!company) return { allowed: false, companyId: null, canWrite: false, isSuper: false };
        const isSuper = company.role === 'super';
        return { allowed: true, companyId: isSuper ? null : company._id, canWrite: !isSuper, isSuper };
    }
    if (req.user?.actorKind === 'Employee') {
        const employee = await Employee.findById(req.user.id).select('company_id employeeType');
        if (!employee) return { allowed: false, companyId: null, canWrite: false, isSuper: false };
        return { allowed: true, companyId: employee.company_id, canWrite: employee.employeeType === 'supervisor', isSuper: false };
    }
    return { allowed: false, companyId: null, canWrite: false, isSuper: false };
};

const SUPER_ONLY_VIEWS = 'The Yometel admin can view this but not change it. Only a Supervisor of the company can.';

const deny = (res: any, code: number, message: string) => res.status(code).json({ status: 'fail', message });

/**
 * Use after protect. Lets a request change a company's data only when it
 * comes from that company: its account or one of its Supervisors (or, with
 * `staff: true`, any of its employees). The super admin is refused.
 * `productOf(req)` may return the product id the request touches; a product
 * of another company is refused.
 */
const requireCompanyWriter = (opts: { staff?: boolean, productOf?: (req: any) => any } = {}) => async (req: any, res: any, next: any) => {
    try {
        if (!req.user) return deny(res, 401, 'Please sign in again.');
        const scope = await resolveCompanyScope(req);
        if (!scope.allowed) return deny(res, 403, 'You do not have permission to do this.');
        if (scope.isSuper) return deny(res, 403, SUPER_ONLY_VIEWS);
        if (!opts.staff && !scope.canWrite) return deny(res, 403, 'Only a Supervisor can do this.');
        const id = opts.productOf ? await opts.productOf(req) : null;
        if (id) {
            const Product = require('../models/productModel');
            const product = /^[a-f0-9]{24}$/i.test(String(id)) ? await Product.findById(id).select('company_id').lean() : null;
            if (product && String(product.company_id) !== String(scope.companyId)) return deny(res, 403, 'This product belongs to another company.');
        }
        req.companyScope = scope;
        next();
    } catch (error) {
        next(error);
    }
};

/** Use after protect on a router: the super admin may read, never change. */
const blockSuperWrites = async (req: any, res: any, next: any) => {
    try {
        // Looking a code up (…/resolve) changes nothing.
        if (req.method === 'GET' || /\/resolve$/.test(req.path) || !req.user || !['Company'].includes(req.user.actorKind)) return next();
        const scope = await resolveCompanyScope(req);
        if (scope.isSuper) return deny(res, 403, SUPER_ONLY_VIEWS);
        next();
    } catch (error) {
        next(error);
    }
};

module.exports = { resolveCompanyScope, requireCompanyWriter, blockSuperWrites, SUPER_ONLY_VIEWS };
