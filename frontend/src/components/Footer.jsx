import { Link } from 'react-router-dom';
import BrandLogo from './BrandLogo';

export default function Footer() {
  return (
    <footer className="bg-surface-container-low border-t border-outline-variant/15 w-full py-12">
      <div className="flex flex-col md:flex-row justify-between items-center px-margin-mobile md:px-margin-desktop space-y-stack-md md:space-y-0 max-w-container-max mx-auto">
        <div className="flex flex-col items-center md:items-start">
          <BrandLogo />
          <span className="font-body-sm text-body-sm text-on-surface-variant mt-2.5 block">
            © {new Date().getFullYear()} Memory Chain. Preserving eternal bonds on-chain.
          </span>
        </div>
        <div className="flex flex-wrap justify-center md:justify-end gap-6 font-body-sm text-body-sm font-label-md text-label-md">
          <Link to="/privacy" className="text-on-tertiary-fixed-variant hover:text-primary transition-colors cursor-pointer">
            Privacy Policy
          </Link>
          <Link to="/terms" className="text-on-tertiary-fixed-variant hover:text-primary transition-colors cursor-pointer">
            Terms of Service
          </Link>
          <Link to="/support" className="text-on-tertiary-fixed-variant hover:text-primary transition-colors cursor-pointer">
            Support
          </Link>
          <Link to="/faq" className="text-on-tertiary-fixed-variant hover:text-primary transition-colors cursor-pointer">
            FAQ
          </Link>
        </div>
      </div>
    </footer>
  );
}
